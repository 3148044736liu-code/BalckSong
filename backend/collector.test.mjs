import assert from "node:assert/strict";
import { createServer } from "node:http";
import { mkdtemp, rmdir } from "node:fs/promises";
import { tmpdir } from "node:os";
import { setTimeout as delay } from "node:timers/promises";
import { WebSocketServer } from "ws";
import { source } from "./collector.ts";
import { subscribe } from "./pipeline.ts";
import { bindings } from "./bindings.ts";

const dir = await mkdtemp(tmpdir() + "/tide-managed-");
const collectorSocket = dir + "/upstream.sock";
const roomId = "123456";
const scope = {
  roomId,
  session_id: "session",
  merchant_id: "merchant",
  simulated: false,
};
const owner = crypto.randomUUID();
const config = {
  TIDE_HUB_BINDINGS: JSON.stringify([{ owner, room: roomId, roomId }]),
  TIDE_COLLECTOR_SOCKET: collectorSocket,
};
assert.equal(bindings(config).get(owner).room, roomId);
assert.throws(() =>
  bindings({
    ...config,
    TIDE_HUB_BINDINGS: JSON.stringify([{ owner, room: "222", roomId }]),
  }),
);
assert.equal(source({ TIDE_DYHUB_PORT: "8757" }), 8757);
assert.deepEqual(source({ TIDE_DYHUB_PORT: "8757", TIDE_DYHUB_MANAGED: "1" }), {
  managed: 8757,
});
const releases = [];
const server = createServer((req, res) => {
  releases.push([req.method, req.url]);
  res.writeHead(releases.length === 1 ? 503 : 200).end('{"ok":true}');
});
const ws = new WebSocketServer({ server, path: "/ws" });
let attempts = 0;
ws.on("connection", (socket, req) => {
  const n = ++attempts;
  assert.equal(
    new URL(req.url, "http://localhost").searchParams.get("roomId"),
    roomId,
  );
  const send = (data) => socket.send(JSON.stringify({ roomId, ...data }));
  send({ type: "__hello" });
  send({ type: "__connecting" });
  if (n === 3) {
    send({ type: "__error", error: "private detail" });
    socket.close();
    return;
  }
  send({ type: "__connected", room: { roomId, status: "live" } });
  const chat = {
    type: "chat",
    platform: "douyin",
    ts: Date.now(),
    data: { content: "多少钱" },
  };
  send({ ...chat, roomId: "999", id: "wrong" });
  send({ ...chat, id: "first" });
  if (n === 1) socket.close();
  else send({ ...chat, id: "second" });
});
await new Promise((r) => server.listen(collectorSocket, r));
const states = [],
  events = [];
const start = () =>
  subscribe(
    scope,
    { managed: collectorSocket },
    (e) => events.push(e.event_id),
    (s) => states.push(s),
  );
try {
  const stop = start();
  for (let i = 0; i < 50 && events.length < 2; i++) await delay(100);
  assert.deepEqual(events, ["first", "second"]);
  assert.equal(attempts, 2);
  assert.ok(states.includes("reconnecting"));
  assert.equal(states.at(-1), "live");
  await stop();
  await stop();
  assert.deepEqual(
    releases,
    Array(2).fill(["POST", "/api/rooms/123456/disconnect"]),
  );
  const end = start();
  await delay(1300);
  assert.equal(states.at(-1), "error");
  assert.equal(attempts, 3);
  await end();
  console.log(
    "PASS managed join, progress, isolation, reconnect, dedupe, bounded release, terminal failure",
  );
} finally {
  for (const client of ws.clients) client.terminate();
  ws.close();
  await new Promise((r) => server.close(r));
  await rmdir(dir);
}
