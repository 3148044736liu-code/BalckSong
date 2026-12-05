import { displayUser } from "./display-user.mjs";
import WebSocket from "ws";

const key = process.env.TIDE_STUDIO_TOKEN;
const roomId = process.env.TIDE_STUDIO_ROOM;
if (!/^[a-f0-9]{64}$/.test(key) || !/^\d{1,24}$/.test(roomId))
  throw Error("Invalid configuration");

let current;
let channel;
let queue = Promise.resolve();
let retries = 0;
function change(run) {
  queue = queue
    .then(async () => {
      if (current?.id === run) return;
      if (current) {
        const last = current;
        current = undefined;
        last.socket.terminate();
        const response = await fetch(
          "http://127.0.0.1:8757/api/rooms/" + roomId + "/disconnect",
          {
            method: "POST",
            signal: AbortSignal.timeout(5000),
            redirect: "error",
          },
        );
        if (!response.ok) console.error("Room release failed");
      }
      if (!run || channel.readyState !== WebSocket.OPEN) return;
      const socket = new WebSocket(
        "ws://127.0.0.1:8757/ws?roomId=" +
          roomId +
          "&types=chat,room,roomStatus",
        { maxPayload: 65536, handshakeTimeout: 5000, perMessageDeflate: false },
      );
      current = { id: run, socket };
      function report(frame) {
        if (
          current?.socket === socket &&
          channel.readyState === WebSocket.OPEN &&
          channel.bufferedAmount < 1048576
        )
          channel.send(JSON.stringify({ run, ...frame }));
      }
      socket.on("error", () => socket.terminate());
      socket.once("close", () => report({ status: "error" }));
      socket.on("message", (body) => {
        let e;
        try {
          e = JSON.parse(body.toString());
        } catch {
          return;
        }
        if (e?.roomId !== roomId) return;
        if (e.type === "__error") return report({ status: "error" });
        if (e.type === "__connected") return report({ status: e.room?.status });
        if (e.type === "roomStatus") return report({ status: e.data?.status });
        if (!["chat", "room"].includes(e.type)) return;
        const data =
          e.type === "chat"
            ? { content: e.data?.content }
            : { total: e.data?.total };
        report({
          event: {
            type: e.type,
            ts: e.ts,
            id: e.id,
            roomId,
            user: displayUser(e),
            data,
          },
        });
      });
    })
    .catch(() => console.error("Local room operation failed"));
}
function attach() {
  const ws = new WebSocket("wss://himice.net/tide-copilot/api/studio", {
    headers: { authorization: "Bearer " + key },
    maxPayload: 1024,
    handshakeTimeout: 10000,
    perMessageDeflate: false,
  });
  channel = ws;
  let timeout;
  function renew() {
    clearTimeout(timeout);
    timeout = setTimeout(() => ws.terminate(), 45000);
  }
  ws.on("open", () => {
    console.log("online");
    renew();
  });
  ws.on("ping", renew);
  ws.on("message", (data) => {
    let frame;
    try {
      frame = JSON.parse(data.toString());
    } catch {
      return;
    }
    if (frame?.run === null || /^[a-f0-9-]{36}$/.test(frame?.run)) {
      retries = 0;
      change(frame.run);
    }
  });
  ws.on("error", () => ws.terminate());
  ws.once("close", () => {
    clearTimeout(timeout);
    change(null);
    if (++retries <= 8)
      setTimeout(attach, Math.min(30000, 1000 * 2 ** retries));
    else console.error("Connection retry budget exhausted");
  });
}
attach();
