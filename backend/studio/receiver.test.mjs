import { displayUser } from "./display-user.mjs";
import { receiver } from "./receiver.mjs";
import { serve } from "./gateway.mjs";
import { EventBus } from "../vendor/dyhub/pipeline/eventBus.ts";
import { createHash, randomBytes } from "node:crypto";
import { WebSocket } from "ws";
import { once } from "node:events";
import { mkdtemp, rmdir } from "node:fs/promises";
import { tmpdir } from "node:os";
import assert from "node:assert/strict";
const dir = await mkdtemp(tmpdir() + "/tide-source-");
const key = randomBytes(32).toString("hex");
const bus = new EventBus();
const room = "123456";
const remote = await receiver(
  dir + "/studio",
  room,
  createHash("sha256").update(key).digest("hex"),
  bus,
);
const stop = await serve(dir + "/collector", new Set([room]), remote, bus);
const bad = new WebSocket("ws+unix://" + dir + "/studio:/studio");
const [err] = await once(bad, "error");
assert.match(err.message, /403/);
const agent = new WebSocket("ws+unix://" + dir + "/studio:/studio", {
  headers: { authorization: "Bearer " + key },
});
const next = async (ws) =>
  JSON.parse((await once(ws, "message"))[0].toString());
assert.equal((await next(agent)).run, null);
const sync = next(agent);
agent.send(JSON.stringify({ clock: "ping", client: 123.5 }));
const pong = await sync;
assert.equal(pong.clock, "pong");
assert.equal(pong.client, 123.5);
assert(pong.sent >= pong.received);
const ready = next(agent);
const app = new WebSocket("ws+unix://" + dir + "/collector:/ws?roomId=" + room);
const frames = [];
app.on("message", (data) => frames.push(JSON.parse(data.toString())));
const { run } = await ready;
const e = {
  roomId: room,
  type: "chat",
  id: "1",
  user: { nickname: "  小岛  ", id: "private", avatar: "private" },
  ts: Date.now(),
  timing: {
    source: "platform",
    precision_ms: 1000,
    captured_at: Date.now(),
    uncertainty_ms: 25,
    calibrated: true,
    secret: "excluded",
  },
  data: { content: "测试", private: "unused" },
};
agent.send(JSON.stringify({ run: "wrong", event: e }));
agent.send(JSON.stringify({ run, event: { ...e, roomId: "5" } }));
agent.send(JSON.stringify({ run, event: e }));
assert.deepEqual(displayUser(e), { nickname: "小岛" });
const frame = { ...e, user: { ...e.user, id: "12345678" } };
const anon = displayUser(frame, run);
assert.match(anon.viewer, /^[a-f0-9]{64}$/);
assert.equal(displayUser({ type: "chat", user: anon }).viewer, anon.viewer);
assert.notEqual(anon.viewer, displayUser(frame, "next").viewer);
assert.notEqual(
  anon.viewer,
  displayUser({ ...frame, user: { nickname: "小岛", id: "87654321" } }, run)
    .viewer,
);
assert.equal(anon.id, undefined);
for (const [id, nickname] of Object.entries({
  2: "海🌊",
  3: null,
  4: "   ",
  5: "长".repeat(65),
  6: 42,
})) {
  agent.send(JSON.stringify({ run, event: { ...e, id, user: { nickname } } }));
}
agent.send(
  JSON.stringify({
    run,
    event: { ...e, id: "7", type: "room", data: { total: 5 } },
  }),
);
for (let n = 0; n < 100 && !frames.some((f) => f.id === "7"); n++)
  await new Promise((r) => setTimeout(r, 20));
const chats = frames.filter((f) => f.type === "chat");
assert.equal(chats[0].timing.calibrated, true);
assert.equal(chats[0].timing.uncertainty_ms, 25);
assert.equal(chats[0].timing.secret, undefined);
assert.deepEqual(
  chats.map((f) => f.user),
  [
    { nickname: "小岛" },
    { nickname: "海🌊" },
    undefined,
    undefined,
    undefined,
    undefined,
  ],
);
assert.equal(frames.find((f) => f.id === "7").user, undefined);
assert.deepEqual(
  frames.filter((f) => f.type === "chat").map((f) => f.data),
  Array(6).fill({ content: "测试" }),
);
const stale = remote.issue();
const ticket = remote.issue();
const desktopWs = (code) =>
  new WebSocket("ws+unix://" + dir + "/studio:/studio", {
    headers: { authorization: code },
  });
async function forbidden(auth) {
  const [denied] = await once(desktopWs(auth), "error");
  assert.match(denied.message, /403/);
}
await forbidden("Pair " + stale.code);
const pc = desktopWs("Pair " + ticket.code);
const paired = await next(pc);
assert.equal(paired.roomId, room);
assert.match(paired.token, /^[a-f0-9]{64}$/);
await forbidden("Pair " + ticket.code);
await forbidden("Bearer " + key);
const resumed = desktopWs("Bearer " + paired.token);
assert.equal((await next(resumed)).run, run);
const done = next(resumed);
await stop();
assert.equal((await done).run, null);
remote.close();
await rmdir(dir);
console.log(
  "PASS unauthorized rejected, approved run, bounded payload, isolation and release",
);
