import { bindings } from "./bindings.ts";
import { createApp } from "./server.ts";
import assert from "node:assert/strict";
import { startHub } from "./hub.ts";
import { startAuthorized } from "./workspace.ts";
import { request } from "node:http";
import { setTimeout as wait } from "node:timers/promises";
import { mkdtemp, rmdir } from "node:fs/promises";
import { tmpdir } from "node:os";
assert.match(process.env.TIDE_DB ?? "", /^tide_[a-z0-9_]+_test$/, "Use an isolated Tide test database");
const dir = await mkdtemp(tmpdir() + "/dyhub-");
const socketPath = dir + "/hub.sock";
const room = "123456",
  roomId = "9876543210000000123";
const second = { room: "654321", roomId: "9876543210000000124" };
const close = await startHub(socketPath, new Set([roomId, second.roomId]));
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
  const other = (await b("open")).workspace;
  delete process.env.TIDE_DYHUB_PORT;
  Object.assign(process.env, {
    TIDE_OWNER: owner,
    TIDE_ROOM: room,
    TIDE_DYHUB_ROOM: roomId,
    TIDE_HUB_SOCKET: socketPath,
  });
  assert.equal((await a("probe", { room })).authorized, true);
  assert.equal((await b("probe", { room })).authorized, false);
  const entries = [
    { owner, room, roomId },
    { owner: other, ...second },
  ];
  delete process.env.TIDE_OWNER;
  delete process.env.TIDE_ROOM;
  delete process.env.TIDE_DYHUB_ROOM;
  process.env.TIDE_HUB_BINDINGS = JSON.stringify(entries);
  for (const field of ["roomId", "owner", "room"]) {
    const invalid = [entries[0], { ...entries[1], [field]: entries[0][field] }];
    assert.throws(
      () =>
        bindings({
          ...process.env,
          TIDE_HUB_BINDINGS: JSON.stringify(invalid),
        }),
      /duplicate/,
    );
  }
  await b("start", { room, mode: "dyhub", title: "跨店拒绝" }, 400);
  const otherSession = (
    await b("start", { room: second.room, mode: "dyhub", title: "第二家店" })
  ).view;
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
  const otherChat = {
    ...chat,
    roomId: second.roomId,
    data: { content: "停车在哪里" },
  };
  assert.equal(await send(otherChat), 202);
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
  const otherEvents = (await b("read")).events;
  assert.equal(otherEvents.filter((e) => e.kind === "chat").length, 1);
  assert.equal(
    otherEvents.some((e) => e.kind === "room"),
    false,
  );
  assert.match(JSON.stringify(otherEvents), /停车在哪里/);
  assert.doesNotMatch(JSON.stringify(events), /停车在哪里/);
  await b("read", { view: session }, 400);
  await a("note", { session, content: "测试" }, 400);
  await a("note", { session, content: "测试", ocr: true, online: "10" }, 400);
  const review = await a("note", { session, content: "窗口测试", ocr: true });
  const chats = review.events.filter((e) => e.kind === "chat");
  assert.deepEqual(
    chats.map((e) => e.source),
    ["dyhub", "ocr"],
  );
  assert.equal(chats[1].payload.nickname, "窗口识别");
  async function question(id, content, viewer) {
    const frame = {
      ...chat,
      id,
      ts: Date.now(),
      user: { nickname: "同名用户", viewer },
      data: { content },
    };
    assert.equal(await send(frame), 202);
    for (let attempt = 0; attempt < 30; attempt++) {
      await wait(35);
      const entry = (await a("read")).events.find((e) => e.event_id === id);
      if (entry) return entry.payload;
    }
    assert.fail("Missing chat " + id);
  }
  const first = "a".repeat(64),
    otherViewer = "b".repeat(64);
  await question("v1", "双人套餐多少钱", first);
  const stranger = await question("v2", "多少钱", otherViewer);
  assert.equal(stranger.status, "需追问");
  assert.equal(stranger.context.previous, undefined);
  const reply = await question("v3", "那里面有什么", first);
  assert.equal(reply.context.previous, "v1");
  assert.match(reply.reply, /测试资料/);
  assert.equal(reply.viewer, undefined);
  assert.equal(reply.hasViewer, true);
  await question("v4", "我们三个人想吃实惠的");
  const hint = await question("v5", "那我们比较能吃呢");
  assert.equal(hint.status, "需追问");
  assert.equal(hint.context.previous, undefined);
  assert.equal(hint.context.hint, 3);
  assert.doesNotMatch(hint.reply, /元/);
  console.log(
    "PASS same nickname, multiple viewers, anonymous follow-up and legacy hint",
  );
  await a("end", { session });
  await wait(3300);
  assert.equal(await send(chat), 409);
  assert.equal(await send({ ...otherChat, id: "last", ts: Date.now() }), 202);
  await b("end", { session: otherSession });
  await wait(3200);
  console.log(
    "PASS independent subscriptions, duplicate config rejection, cross-store isolation",
  );
  console.log(
    "PASS private DyHub dispatch -> WebSocket -> PG -> workspace, authorized mapping, dedupe, isolation, zero, knowledge, stop",
  );
} finally {
  close();
  server.close();
  await rmdir(dir);
}
