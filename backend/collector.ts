import { request } from "node:http";
import { setTimeout as delay } from "node:timers/promises";
import WebSocket from "ws";

// Managed rooms are exclusive to Tide. Passive sources remain producer-owned.
type Endpoint = string | number;
export type Source = Endpoint | { managed: Endpoint };
export function source(env = process.env): Source | undefined {
  if (env.TIDE_COLLECTOR_SOCKET) {
    const path = env.TIDE_COLLECTOR_SOCKET;
    if (
      !/^\/[A-Za-z0-9_./-]+$/.test(path) ||
      path === env.TIDE_HUB_SOCKET ||
      env.TIDE_DYHUB_PORT
    )
      throw Error("Invalid dedicated DyHub socket");
    return { managed: path };
  }
  if (!env.TIDE_DYHUB_PORT) return env.TIDE_HUB_SOCKET;
  const port = Number(env.TIDE_DYHUB_PORT);
  if (!Number.isInteger(port) || port < 1 || port > 65535)
    throw Error("Invalid DyHub port");
  return env.TIDE_DYHUB_MANAGED === "1" ? { managed: port } : port;
}

export async function pairDesktop(
  room: string,
): Promise<{ code: string; expires: number }> {
  const endpoint = source();
  if (
    !endpoint ||
    typeof endpoint !== "object" ||
    typeof endpoint.managed !== "string"
  )
    throw Error("Unavailable");
  const socketPath = endpoint.managed;
  return new Promise((resolve, reject) => {
    const req = request(
      {
        socketPath,
        path: "/pair/" + room,
        method: "POST",
        signal: AbortSignal.timeout(3000),
      },
      (res) => {
        let body = "";
        res.on("error", reject);
        res.on("data", (chunk) => (body += chunk));
        res.on("end", () => {
          try {
            const { code, expires } = JSON.parse(body);
            if (
              res.statusCode !== 200 ||
              !/^[0-9a-f]{24}$/.test(code) ||
              !Number.isSafeInteger(expires)
            )
              throw Error("Invalid code");
            resolve({ code, expires });
          } catch (err) {
            reject(err);
          }
        });
      },
    );
    req.on("error", reject);
    req.end();
  });
}
function release(endpoint: Endpoint, roomId: string) {
  return new Promise<boolean>((resolve) => {
    const req = request(
      {
        ...(typeof endpoint === "number"
          ? { host: "127.0.0.1", port: endpoint }
          : { socketPath: endpoint }),
        path: "/api/rooms/" + roomId + "/disconnect",
        method: "POST",
        signal: AbortSignal.timeout(3000),
        agent: false,
      },
      (res) => {
        res.resume();
        resolve(res.statusCode === 200);
      },
    );
    req.on("error", () => resolve(false));
    req.end();
  });
}

export function listenRoom(
  target: Source,
  roomId: string,
  publish: (raw: unknown) => void,
  state: (status: string) => void,
) {
  const managed = typeof target === "object";
  if (managed && !/^\d{1,24}$/.test(roomId))
    throw Error("Invalid collector room");
  const endpoint = managed ? target.managed : target;
  const base =
    typeof endpoint === "number"
      ? "ws://127.0.0.1:" + endpoint
      : "ws+unix://" + endpoint + ":";
  const path =
    base +
    "/ws?" +
    (managed || typeof endpoint === "string"
      ? "roomId=" + encodeURIComponent(roomId) + "&"
      : "");
  let stopped = false;
  let terminal = false;
  let socket: WebSocket;
  let timer: ReturnType<typeof setTimeout>;
  let failures = 0;
  let previous = "";
  function progress(status: string) {
    if (stopped || previous === status) return;
    previous = status;
    state(status);
  }
  function connect() {
    progress("connecting");
    const ws = new WebSocket(path + "types=chat,room,roomStatus", {
      maxPayload: 65536,
      perMessageDeflate: false,
      handshakeTimeout: 10000,
    });
    socket = ws;
    ws.on("error", () => ws.terminate());
    let deadline: ReturnType<typeof setTimeout> | undefined;
    ws.onopen = () => {
      if (stopped) return;
      progress("connected");
      if (managed) deadline = setTimeout(() => ws.terminate(), 45000);
    };
    ws.onmessage = ({ data }) => {
      if (
        stopped ||
        terminal ||
        typeof data !== "string" ||
        data.length > 65536
      )
        return;
      let raw;
      try {
        raw = JSON.parse(data);
      } catch {
        return;
      }
      if (raw?.roomId !== roomId) return;
      // DyHub control frames are transport metadata, never merchant messages.
      if (managed && raw.type === "__connecting") return progress("joining");
      if (managed && raw.type === "__error") {
        terminal = true;
        progress("error");
        ws.terminate();
        return;
      }
      if (managed && raw.type === "__connected") {
        if (raw.room?.roomId !== roomId) return;
        const status = raw.room.status;
        if (["live", "closed", "error", "stopped"].includes(status))
          clearTimeout(deadline);
        progress(
          ["live", "closed", "error", "stopped"].includes(status)
            ? status
            : "joining",
        );
        return;
      }
      if (!["chat", "room", "roomStatus"].includes(raw.type)) return;
      if (raw.type !== "roomStatus" || raw.data?.status === "live") {
        clearTimeout(deadline);
        failures = 0;
      }
      publish(raw);
    };
    ws.onclose = () => {
      clearTimeout(deadline);
      if (stopped || terminal) return;
      if (++failures > 5) return progress("offline");
      progress("reconnecting");
      timer = setTimeout(connect, Math.min(15000, 1000 * 2 ** (failures - 1)));
    };
  }
  connect();
  return async () => {
    if (stopped) return;
    stopped = true;
    clearTimeout(timer);
    socket.terminate();
    if (!managed) return;
    for (let attempt = 0; attempt < 3; attempt++) {
      if (await release(endpoint, roomId)) return;
      if (attempt < 2) await delay(300 * (attempt + 1));
    }
    console.error("DyHub room release failed after 3 attempts");
  };
}
