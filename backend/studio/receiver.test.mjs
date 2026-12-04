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
const ready = next(agent);
const app = new WebSocket("ws+unix://" + dir + "/collector:/ws?roomId=" + room);
const frames = [];
app.on("message", (data) => frames.push(JSON.parse(data.toString())));
const { run } = await ready;
const e = {
  roomId: room,
  type: "chat",
  id: "1",
  ts: Date.now(),
  data: { content: "测试", private: "unused" },
};
agent.send(JSON.stringify({ run: "wrong", event: e }));
agent.send(JSON.stringify({ run, event: { ...e, roomId: "5" } }));
agent.send(JSON.stringify({ run, event: e }));
await new Promise((r) => setTimeout(r, 150));
assert.deepEqual(
  frames.filter((f) => f.type === "chat").map((f) => f.data),
  [{ content: "测试" }],
);
const done = next(agent);
await stop();
assert.equal((await done).run, null);
remote.close();
await rmdir(dir);
console.log(
  "PASS unauthorized rejected, approved run, bounded payload, isolation and release",
);
