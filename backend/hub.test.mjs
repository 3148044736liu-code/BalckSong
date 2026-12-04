import { createApp } from "./server.ts";
import assert from "node:assert/strict";
import { startHub } from "./hub.ts";
import { startAuthorized } from "./workspace.ts";
import { request } from "node:http";
import { setTimeout as wait } from "node:timers/promises";
import { mkdtemp, rmdir } from "node:fs/promises";
import { tmpdir } from "node:os";
assert.equal(process.env.TIDE_DB, "tide_copilot_test");
const dir = await mkdtemp(tmpdir() + "/dyhub-");
const socketPath = dir + "/hub.sock";
const room = "123456",
  roomId = "9876543210000000123";
const close = await startHub(socketPath, roomId);
function send(body) {
  return new Promise((resolve, reject) => {
    const req = request(
      {
        socketPath,
        path: "/events",
        method: "POST",
        headers: { "Content-Type": "application/json" },
      },
      (res) => {
        res.resume();
        resolve(res.statusCode);
      },
    );
    req.on("error", reject);
    req.end(JSON.stringify(body));
  });
}
const server = createApp();
await new Promise((r) => server.listen(0, "127.0.0.1", r));
const url = "http://127.0.0.1:" + server.address().port + "/workspace";
function browser() {
  let cookie = "";
  return async function call(action, data = {}, expected = 200) {
    const r = await fetch(url, {
      method: "POST",
      headers: { "x-tide": "1", "content-type": "application/json", cookie },
      body: JSON.stringify({ request: crypto.randomUUID(), action, ...data }),
    });
    if (r.headers.has("set-cookie"))
      cookie = r.headers.get("set-cookie").split(";")[0];
    assert.equal(r.status, expected, action + ":" + r.status);
    return action === "file" && r.ok ? r.arrayBuffer() : r.json();
  };
}
try {
  const a = browser(),
    b = browser();
  const owner = (await a("open")).workspace;
  await b("open");
  delete process.env.TIDE_DYHUB_PORT;
  Object.assign(process.env, {
    TIDE_OWNER: owner,
    TIDE_ROOM: room,
    TIDE_DYHUB_ROOM: roomId,
    TIDE_HUB_SOCKET: socketPath,
  });
  assert.equal((await a("probe", { room })).authorized, true);
  assert.equal((await b("probe", { room })).authorized, false);
  const chat = {
    id: "test-1",
    ts: Date.now(),
    roomId,
    platform: "douyin",
    type: "chat",
    data: { content: "双人套餐多少钱" },
  };
  assert.equal(await send(chat), 409);
  await a("save", {
    category: "套餐",
    name: "双人套餐",
    price: "128",
    expiry: "2099-12-31",
    detail: "测试资料",
  });
  const session = (
    await a("start", { room, mode: "dyhub", title: "合成事件测试" })
  ).view;
  await startAuthorized();
  await wait(200);
  chat.ts = Date.now();
  assert.equal(await send({ ...chat, roomId: room }), 400);
  assert.equal(await send(chat), 202);
  assert.equal(await send(chat), 202);
  assert.equal(
    await send({ ...chat, id: "test-2", type: "room", data: { total: 0 } }),
    202,
  );
  let events = [];
  for (let i = 0; i < 30; i++) {
    await wait(100);
    events = (await a("read")).events;
    if (
      events.some((e) => e.kind === "chat") &&
      events.some((e) => e.kind === "room")
    )
      break;
  }
  assert.equal(events.filter((e) => e.kind === "chat").length, 1);
  assert.match(events.find((e) => e.kind === "chat").payload.reply, /128/);
  assert.equal(events.find((e) => e.kind === "room").payload.online, 0);
  await b("read", { view: session }, 400);
  await a("end", { session });
  await wait(3300);
  assert.equal(await send(chat), 409);
  console.log(
    "PASS private DyHub dispatch -> WebSocket -> PG -> workspace, authorized mapping, dedupe, isolation, zero, knowledge, stop",
  );
} finally {
  close();
  server.close();
  await rmdir(dir);
}
