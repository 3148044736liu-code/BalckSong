import { displayUser } from "./display-user.mjs";
import {
  createHash,
  randomBytes,
  randomUUID,
  timingSafeEqual,
} from "node:crypto";
import { createServer } from "node:http";
import { once } from "node:events";
import { WebSocketServer, WebSocket } from "ws";

export async function receiver(listener, roomId, digest, bus) {
  const expected = Buffer.from(digest, "hex");
  if (expected.length !== 32 || !/^\d{1,24}$/.test(roomId))
    throw Error("Invalid source configuration");
  const server = createServer((req, res) => res.writeHead(404).end());
  const sockets = new WebSocketServer({
    noServer: true,
    maxPayload: 8192,
    perMessageDeflate: false,
  });
  let source;
  let ticket;
  let desktop;
  const hash = (value) => createHash("sha256").update(value).digest();
  function issue() {
    const code = randomBytes(12).toString("hex");
    const expires = Date.now() + 300000;
    ticket = { digest: hash(code), expires };
    return { code, expires };
  }
  let current;
  let alive = false;
  function setStatus(status) {
    if (!current || current.status === status) return;
    current.status = status;
    bus.publish({
      type: "roomStatus",
      id: randomUUID(),
      ts: Date.now(),
      platform: "douyin",
      roomId,
      data: { status },
    });
  }
  function notify() {
    if (source?.readyState === WebSocket.OPEN)
      source.send(JSON.stringify({ run: current?.id ?? null }));
  }
  server.on("upgrade", (req, socket, head) => {
    const auth = req.headers.authorization ?? "";
    const pairing =
      /^Pair [a-f0-9]{24}$/.test(auth) &&
      ticket &&
      ticket.expires > Date.now() &&
      timingSafeEqual(ticket.digest, hash(auth.slice(5)));
    const credential =
      /^Bearer [a-f0-9]{64}$/.test(auth) && hash(auth.slice(7));
    const resume =
      credential &&
      desktop &&
      desktop.expires > Date.now() &&
      timingSafeEqual(credential, desktop.digest);
    const legacy = credential && timingSafeEqual(expected, credential);
    if (
      req.url !== "/studio" ||
      req.headers.origin ||
      !(pairing || resume || (legacy && !source?.desktop))
    ) {
      socket.end("HTTP/1.1 403 Forbidden\r\nConnection: close\r\n\r\n");
      return;
    }
    sockets.handleUpgrade(req, socket, head, (ws) => {
      const previous = source;
      ws.desktop = Boolean(pairing || resume);
      if (pairing) {
        ticket = undefined;
        const token = randomBytes(32).toString("hex");
        desktop = { digest: hash(token), expires: Date.now() + 86400000 };
        ws.send(JSON.stringify({ token, roomId }));
      }
      source = ws;
      if (previous) {
        previous.close(4001, "Replaced");
        setTimeout(() => previous.terminate(), 2000).unref();
      }
      alive = true;
      ws.on("error", () => ws.terminate());
      ws.on("pong", () => {
        if (source === ws) alive = true;
      });
      ws.once("close", () => {
        if (source !== ws) return;
        source = undefined;
        setStatus("error");
      });
      ws.on("message", (body, binary) => {
        if (ws !== source || binary) return;
        const received = Date.now();
        let frame;
        try {
          frame = JSON.parse(body.toString());
        } catch {
          return;
        }
        if (frame?.clock === "ping" && Number.isFinite(frame.client)) {
          if (!ws.lastClock || received - ws.lastClock >= 100) {
            ws.lastClock = received;
            ws.send(
              JSON.stringify({
                clock: "pong",
                client: frame.client,
                received,
                sent: Date.now(),
              }),
            );
          }
          return;
        }
        if (!current || frame?.run !== current.id) return;
        if (
          ["connecting", "live", "closed", "stopped", "error"].includes(
            frame.status,
          )
        ) {
          setStatus(frame.status);
          return;
        }
        const e = frame.event;
        if (
          e?.roomId !== roomId ||
          typeof e.id !== "string" ||
          !e.id ||
          e.id.length > 160 ||
          !Number.isSafeInteger(e.ts) ||
          e.ts < current.since - 1000 ||
          e.ts > Date.now() + 60000
        )
          return;
        let data;
        if (
          e.type === "chat" &&
          typeof e.data?.content === "string" &&
          e.data.content.length <= 500
        )
          data = { content: e.data.content };
        else if (
          e.type === "room" &&
          Number.isSafeInteger(e.data?.total) &&
          e.data.total >= 0
        )
          data = { total: e.data.total };
        else return;
        setStatus("live");
        bus.publish({
          platform: "douyin",
          roomId,
          id: e.id,
          type: e.type,
          ts: e.ts,
          timing:
            e.timing && typeof e.timing === "object"
              ? {
                  source: e.timing.source,
                  precision_ms: e.timing.precision_ms,
                  captured_at: e.timing.captured_at,
                  uncertainty_ms: e.timing.uncertainty_ms,
                  calibrated: e.timing.calibrated === true,
                }
              : undefined,
          user: displayUser(e),
          data,
        });
      });
      setStatus("connecting");
      notify();
    });
  });
  const heart = setInterval(() => {
    if (!source) return;
    if (!alive) return source.terminate();
    alive = false;
    source.ping();
  }, 15000);
  server.listen(listener);
  await once(server, "listening");
  return {
    issue,
    online: () => source?.readyState === WebSocket.OPEN,
    connect(id) {
      if (id !== roomId) throw Error("Unknown room");
      current = {
        id: randomUUID(),
        since: Date.now(),
        status: source ? "connecting" : "error",
      };
      notify();
      return this.getRoomInfo(id);
    },
    getRoomInfo(id) {
      return id === roomId && current
        ? { roomId, status: current.status }
        : null;
    },
    removeRoom(id) {
      if (id !== roomId) return;
      current = undefined;
      notify();
    },
    close() {
      clearInterval(heart);
      source?.terminate();
      sockets.close();
      server.close();
    },
  };
}
