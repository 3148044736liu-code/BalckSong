import assert from "node:assert/strict";
import { createHash, randomBytes, randomUUID } from "node:crypto";
import type { IncomingMessage, ServerResponse } from "node:http";
import { userInfo } from "node:os";
import { Readable } from "node:stream";
import { test } from "node:test";
import pg from "pg";
import { step } from "../agent-worker.ts";
import { verifiedFact } from "../desktop.ts";
import { db, knowledge, suggestion, workspace } from "../workspace.ts";

const socket = process.env.TIDE_VOICE_TEST_SOCKET;

test("queue selection, model failure, in-flight reclassification and repeated workspace reads", {
  skip: !socket && "run with bash tests/run-live-voice-queue.sh",
}, async (t) => {
  assert.match(socket!, /^\/tmp\/tide-voice-pg\.[a-zA-Z0-9]{8}$/);
  const pool = new pg.Pool({
    host: socket, port: 15414, user: userInfo().username, database: "tide_voice_test",
  });
  t.after(() => pool.end());
  t.mock.method(db, "query", pool.query.bind(pool));
  t.mock.method(db, "connect", pool.connect.bind(pool));

  const owner = randomUUID(), session = randomUUID(), archive = randomUUID();
  const key = randomBytes(32).toString("hex");
  const digest = (s: string) => createHash("sha256").update(s).digest("hex");
  Object.assign(process.env, { TIDE_OWNER: owner, TIDE_ROOM: "1", TIDE_DYHUB_ROOM: "1" });
  await pool.query("INSERT INTO spaces(id,digest,ai_enabled,voice_unit) VALUES($1,$2,true,'米')", [owner, digest(key)]);
  await pool.query(
    "INSERT INTO sessions(id,owner,room,title,mode,request_id,ended) VALUES($1,$3,'1','模拟归档','dyhub',gen_random_uuid(),now()),($2,$3,'1','模拟场次','dyhub',gen_random_uuid(),NULL)",
    [archive, session, owner],
  );
  await pool.query(
    "INSERT INTO knowledge(owner,category,name,detail,price,spec) VALUES($1,'套餐','1号｜模拟梨汤','雪梨、冰糖',31,$2)",
    [owner, { link: 1, aliases: ["梨汤"], people: [2], flavor: "清甜" }],
  );
  await pool.query(
    "INSERT INTO knowledge(owner,category,name,detail) VALUES($1,'营业时间','营业时间','每天10:00–18:00')", [owner],
  );
  const client = await pool.connect();
  const k = await knowledge(client, owner);
  const automatic = await verifiedFact(client, owner, "几点开门");
  client.release();
  assert.equal(automatic?.text, "营业时间：每天10:00–18:00");

  async function insert(id: string, q: string, kind = "chat", extra = {}, scope = session) {
    const context = { greetingSeed: id };
    const payload = {
      ...suggestion(k, q, context), nickname: "测试海星", content: q, context,
      dialogueVersion: 3, version: k.version, group: id, state: "queued", ...extra,
    };
    await pool.query(
      "INSERT INTO events(session_id,event_id,source,occurred,kind,payload) VALUES($1,$2,'dyhub',now(),$3,$4)",
      [scope, id, kind, payload],
    );
    return JSON.parse(JSON.stringify(payload));
  }
  async function get(id: string, scope = session) {
    return (await pool.query("SELECT payload FROM events WHERE session_id=$1 AND event_id=$2", [scope, id])).rows[0].payload;
  }

  const q = "1号多少钱";
  const actor = digest("field14 synthetic actor");
  const staff = await insert("staff", q, "staff_chat", { viewer: actor, participantRole: "assistant", participantEvidence: "collector" });
  const legacy = await insert("legacy", q, "chat", { viewer: actor });
  const stale = await insert("stale", q, "chat", { viewer: actor, state: "running", claimed: 0 });
  const otherSession = await insert("same-id", q, "chat", { participantRole: "host" }, archive);
  const nonchat = await insert("room", q, "room");
  assert.deepEqual(
    (await pool.query("SELECT event_id FROM tide_legacy_staff($1) ORDER BY event_id", [session])).rows.map(r => r.event_id),
    ["legacy", "stale"],
  );

  let calls = 0;
  let scenario: "price" | "offline" | "reclassify" = "price";
  t.mock.method(globalThis, "fetch", async () => {
    calls++;
    if (scenario === "offline") return new Response(null, { status: 503 });
    if (scenario === "reclassify") {
      await pool.query("UPDATE events SET payload=payload||$3::jsonb WHERE event_id=$1 AND session_id=$2",
        ["changed", session, { participantRole: "assistant" }]);
    }
    return Response.json({ choices: [{ message: { content: JSON.stringify({
      scene: "意向客户", intents: ["价格"], reply: "您好，您问的1号，现在是31米。", sources: [1],
    }) } }] });
  });

  assert.equal(await step(), false);
  assert.equal(calls, 0);
  await insert("same-id", q);
  const concurrent = await Promise.all([step(), step()]);
  assert.equal(concurrent.filter(Boolean).length, 1);
  const ready = await get("same-id");
  assert.equal(ready.voiceRoute, "豆包撰写");
  assert.equal(ready.reply, "您问的1号，现在是31米。");
  assert.equal(calls, 1);

  scenario = "offline";
  const original = await insert("failed", "买了退不了");
  assert.equal(await step(), true);
  const failed = await get("failed");
  assert.equal(failed.usage.reason, "HTTP 503");
  assert.equal(failed.voiceRoute, "规则建议");
  assert.equal(failed.reply, original.reply);
  assert.equal(failed.brief, original.brief);
  assert.equal(calls, 2);

  scenario = "reclassify";
  const before = await insert("changed", q);
  assert.equal(await step(), true);
  const changed = await get("changed");
  assert.equal(changed.reply, before.reply);
  assert.equal(changed.usage, undefined);
  assert.equal(calls, 3);
  assert.equal(await step(), false);
  for (const [id, expected] of [["staff", staff], ["legacy", legacy], ["stale", stale], ["room", nonchat]] as const)
    assert.deepEqual(await get(id), expected);
  assert.deepEqual(await get("same-id", archive), otherSession);

  await insert("hello", "第一次来", "chat", { state: "rules" });
  const context = { previous: "same-id", check: "价格" as const, topic: k.items.find(r => r.category === "套餐")!.id };
  const follow = suggestion(k, "核实了吗", context);
  assert.notEqual(follow.reply, follow.brief);
  await insert("follow", "核实了吗", "chat", { ...follow, context, state: "rules" });

  // Exercise the workspace handler and both fields without an HTTP server or a sender.
  async function snapshot() {
    const req = Object.assign(Readable.from([Buffer.from(JSON.stringify({ action: "read", view: session }))]), {
      method: "POST",
      headers: { "content-type": "application/json", "x-tide": "1", cookie: "tide_space=" + key },
    });
    let status = 0, body = "";
    const res = {
      setHeader() {},
      writeHead(code: number) { status = code; return this; },
      end(text: string) { body = text; },
    };
    await workspace(req as IncomingMessage, res as unknown as ServerResponse, () => []);
    assert.equal(status, 200);
    return JSON.parse(body).events as { event_id: string; payload: { reply: string; brief: string } }[];
  }
  for (let i = 0; i < 3; i++) {
    const events = await snapshot();
    const welcome = "欢迎测试海星来到直播间，想了解什么尽管问。";
    for (const [id, reply, brief] of [
      ["same-id", ready.reply, ready.brief], ["failed", original.reply, original.brief],
      ["hello", welcome, welcome], ["follow", follow.reply, follow.brief],
    ]) {
      const p = events.find(e => e.event_id === id)!.payload;
      assert.equal(p.reply, reply);
      assert.equal(p.brief, brief);
    }
  }
  assert.equal(calls, 3);
});
