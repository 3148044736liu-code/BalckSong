import assert from "node:assert/strict";
import { once } from "node:events";
import { createHash, randomBytes, randomUUID } from "node:crypto";
import { mkdtemp, readFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { setTimeout as wait } from "node:timers/promises";
import WebSocket from "ws";
import { receiver } from "./studio/receiver.mjs";
import { serve } from "./studio/gateway.mjs";
import { EventBus } from "./vendor/dyhub/pipeline/eventBus.ts";
import { createApp } from "./server.ts";
import { db, startAuthorized } from "./workspace.ts";
assert.match(process.env.TIDE_DB ?? "", /^tide_[a-z0-9_]+_test$/);
const dir = await mkdtemp(tmpdir() + "/tide-desktop-");
const room = "123456",
  boot = randomUUID(),
  bus = new EventBus();
const digest = createHash("sha256").update(randomBytes(32)).digest("hex");
process.env.TIDE_COLLECTOR_SOCKET = dir + "/collector";
const openRelay = () =>
  receiver(dir + "/studio", room, digest, bus, dir + "/device.json");
let relay = await openRelay(),
  ws,
  run,
  key,
  stop;
const app = createApp();
app.listen(0, "127.0.0.1");
await once(app, "listening");
function browser() {
  let cookie = "";
  return async (action, p = {}, status = 200) => {
    const resp = await fetch(
      "http://127.0.0.1:" + app.address().port + "/workspace",
      {
        method: "POST",
        headers: { cookie, "x-tide": "1", "content-type": "application/json" },
        body: JSON.stringify({ action, request: randomUUID(), ...p }),
      },
    );
    if (resp.headers.has("set-cookie"))
      cookie = resp.headers.get("set-cookie").split(";")[0];
    const body = await resp.json();
    assert.equal(resp.status, status, action + " " + (body.error ?? ""));
    return body;
  };
}
async function until(f, label) {
  for (let i = 0; i < 125; i++) {
    const v = await f();
    if (v) return v;
    await wait(160);
  }
  throw Error("Timed out: " + label);
}
const commands = [];
let accessCode,
  holdNext = false,
  ambiguous = false;
const beat = () => ({
  boot,
  run,
  sender: !!run,
  senderReason: run ? "ready" : "waiting_room",
  clientVersion: "1.3.0",
});
function attach(auth) {
  ws = new WebSocket("ws+unix://" + dir + "/studio:/studio", {
    headers: { authorization: auth },
  });
  const client = ws;
  const timer = setInterval(() => {
    if (client.readyState === WebSocket.OPEN)
      client.send(JSON.stringify(beat()));
  }, 1000);
  client.once("close", () => clearInterval(timer));
  client.on("open", () => client.send(JSON.stringify(beat())));
  ws.on("message", (raw) => {
    const f = JSON.parse(raw);
    if (f.token) key = f.token;
    if (f.ticket) accessCode = f.ticket;
    if (f.command) {
      commands.push(f.command);
      ws.send(
        JSON.stringify({
          run,
          ack: {
            id: f.command.id,
            state: holdNext ? "failed" : ambiguous ? "unknown" : "submitted",
            reason: holdNext
              ? "draft_present"
              : ambiguous
                ? "receipt_missing"
                : undefined,
          },
        }),
      );
    } else if (Object.hasOwn(f, "run")) {
      run = f.run;
      if (run) {
        ws.send(JSON.stringify({ run, status: "live" }));
        ws.send(JSON.stringify({ boot, run, sender: true }));
      }
    }
  });
}
function chat(id, content) {
  ws.send(
    JSON.stringify({
      run,
      event: {
        roomId: room,
        id,
        ts: Date.now(),
        type: "chat",
        user: { nickname: "测试观众" },
        data: { content },
      },
    }),
  );
}
try {
  const a = browser(),
    b = browser(),
    guest = browser();
  const home = await a("open");
  await b("open");
  await guest("open");
  process.env.TIDE_HUB_BINDINGS = JSON.stringify([
    { owner: home.workspace, room, roomId: room },
  ]);
  stop = await serve(dir + "/collector", new Set([room]), relay, bus);
  const { code } = await a("inviteWorkspace");
  await b("joinWorkspace", { code });
  await guest("joinWorkspace", { code }, 400);
  assert.equal((await b("open")).workspace, home.workspace);
  assert.notEqual((await guest("read")).workspace, home.workspace);
  process.env.TIDE_SINGLE_STORE = "1";
  const counts = () =>
    db.query("SELECT count(*)::int as n FROM spaces").then((r) => r.rows[0].n);
  const before = await counts();
  const fresh = browser();
  assert.equal((await fresh("open")).access, "locked");
  assert.equal(await counts(), before);
  assert.equal((await guest("open")).access, "locked");
  const pair = await a("pair", { room });
  attach("Pair " + pair.code);
  await until(() => key, "pair");
  assert.ok(!(await readFile(dir + "/device.json", "utf8")).includes(key));
  ws.close();
  await once(ws, "close");
  await stop();
  relay.close();
  await wait(100);
  relay = await openRelay();
  stop = await serve(dir + "/collector", new Set([room]), relay, bus);
  attach("Bearer " + key);
  await once(ws, "open");
  ws.send(JSON.stringify({ access: "open" }));
  await until(() => accessCode, "desktop login");
  await fresh("desktopLogin", { code: accessCode });
  assert.equal((await fresh("open")).workspace, home.workspace);
  await guest("desktopLogin", { code: accessCode }, 400);
  await startAuthorized();
  const id = await until(async () => {
    const d = await b("read");
    return d.senderReady && d.view;
  }, "auto start");
  assert.equal((await a("read")).sessions[0].auto_replies, false);
  const info = {
    name: "门店地址",
    category: "门店地址",
    detail: "荣山寮村二号",
  };
  const address = (await a("save", info)).items.find(
    (x) => x.name === info.name,
  );
  await a("save", {
    name: "营业时间",
    category: "营业时间",
    detail: "09:00-18:00",
  });
  async function item(event) {
    return (await a("read")).events.find((e) => e.event_id === event);
  }
  chat("m1", "停车场怎么走");
  await until(() => item("m1"), "captured");
  await a("sendReply", {session:id, event:"m1", text:"🌊".repeat(50)+"。"}, 400);
  assert.equal((await item("m1")).delivery,null);
  await guest("sendReply", { session: id, event: "m1", text: "测试回复" }, 403);
  await Promise.all(
    [a, b].map((call) =>
      call("sendReply", { session: id, event: "m1", text: "测试回复" }),
    ),
  );
  await until(
    async () => (await item("m1"))?.delivery === "submitted",
    "manual receipt",
  );
  assert.equal(commands.length, 1);
  await a("setAutoReplies", { session: id, enabled: true });
  chat("edit", "请问地址是什么");
  chat("sensitive", "明晚有房吗，多少钱？");
  await until(
    async () => (await item("edit"))?.delivery === "queued",
    "auto queued",
  );
  await b("save", { id: address.id, ...info, detail: "荣山寮村三号" });
  await until(
    async () => (await item("edit"))?.delivery === "cancelled",
    "edited evidence",
  );
  assert.equal((await item("sensitive")).delivery, null);
  chat("hours", "几点开门");
  await until(
    async () => (await item("hours"))?.delivery === "submitted",
    "auto receipt",
  );
  assert.deepEqual(
    commands.map((x) => x.text),
    ["测试回复", "营业时间：09:00-18:00"],
  );
  await a("setAutoReplies", { session: id, enabled: false });
  const view = await b("read");
  assert.equal(view.connection.connected, true);
  assert.equal(view.connection.version, "1.3.0");
  chat("retry-case", "手动重试样例");
  await until(() => item("retry-case"), "retry case");
  holdNext = true;
  const retrySend = () =>
    a("sendReply", { session: id, event: "retry-case", text: "手动回复" });
  await retrySend();
  await until(
    async () => (await item("retry-case"))?.delivery_reason === "draft_present",
    "specific failure",
  );
  const failedAttempt = commands.at(-1).id;
  holdNext = false;
  ambiguous = true;
  await retrySend();
  await until(
    async () => (await item("retry-case"))?.delivery === "unknown",
    "fresh retry",
  );
  assert.notEqual(commands.at(-1).id, failedAttempt);
  await retrySend();
  assert.equal((await item("retry-case")).delivery, "unknown");

  await a("end", { session: id });
  await wait(4000);
  assert.equal((await b("read")).sessions.filter((s) => !s.ended).length, 0);
  console.log(
    "PASS persistent device, room auto-start, two browsers, one-time invite, unrelated browser, manual deduplication, automatic evidence recheck, low-risk allowlist, end stays ended",
  );
} finally {
  ws?.terminate();
  await stop?.();
  relay.close();
  app.close();
  await db.end();
}
