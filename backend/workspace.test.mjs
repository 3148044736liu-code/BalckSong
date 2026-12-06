import { createApp } from "./server.ts";
import { db } from "./workspace.ts";
import assert from "node:assert/strict";
assert.match(process.env.TIDE_DB ?? "", /^tide_[a-z0-9_]+_test$/, "Use an isolated Tide test database");
async function eligibleEnd(client, session) {
  await db.query("UPDATE sessions SET started=started - interval '5 minutes' WHERE id=$1 AND ended IS NULL", [session]);
  const result = await client("end", { session });
  assert.equal(result.endedReview.archived, true);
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
  await a("open");
  await b("open");
  const trial = (await a("start", {room:"196",title:"短试播",mode:"manual"})).view;
  await db.query("UPDATE sessions SET started=now()-interval '133 seconds' WHERE id=$1", [trial]);
  const closed = await a("end", {session:trial});
  assert.equal(closed.endedReview.archived, false);
  assert(!closed.sessions.some(row => row.id === trial));
  assert.equal((await db.query("SELECT 1 FROM review_archives WHERE session_id=$1",[trial])).rowCount, 0);
  await a("report", {session:trial}, 400);
  await a("read", {view:trial}, 400);
  const bounds = await db.query(`SELECT
    tide_review_eligible(now(), now()+interval '299.999 seconds') AS under,
    tide_review_eligible(now(), now()+interval '300 seconds') AS exact`);
  assert.deepEqual(bounds.rows[0], {under:false, exact:true});
  assert.equal((await a("probe", { room: "123456" })).authorized, false);
  await a("start", { room: "123456", mode: "dyhub", title: "测试" }, 400);
  const item = {
    category: "套餐",
    name: "双人套餐",
    price: "128",
    expiry: "2099-12-31",
    detail: "测试资料",
    file: Buffer.from("%PDF-1.4 demo").toString("base64"),
  };
  const id = (await a("save", item)).items[0].id;
  await b("file", { id }, 400);
  assert((await a("file", { id })).byteLength > 0);
  const create = {
    room: "123456",
    title: "测试",
    mode: "demo",
    request: crypto.randomUUID(),
  };
  const s = (await a("start", create)).view;
  assert.equal((await a("start", create)).sessions.length, 1);
  await b("read", { view: s }, 400);
  await b("stage", { session: s, stage: 1 }, 400);
  const req = { session: s, request: crypto.randomUUID() };
  await Promise.all([a("step", req), a("step", req)]);
  const d = await a("read");
  assert.equal(d.events.length, 3);
  const q = d.events.find((e) => e.kind === "chat");
  assert.match(q.payload.reply, /128/);
  await a("answer", { session: s, event: q.event_id, answered: true });
  await a("stage", { session: s, stage: 3 });
  await eligibleEnd(a, s);
  await a("step", { session: s }, 400);
  const hist = await a("read", { view: s });
  assert(
    hist.events[2].answered &&
      hist.sessions[0].ended &&
      hist.sessions[0].stage === 3,
  );
  await a("save", { ...item, id, expiry: "2000-02-02" });
  const s2 = (
    await a("start", {
      ...create,
      request: crypto.randomUUID(),
      mode: "manual",
    })
  ).view;
  const m = await a("note", {
    session: s2,
    content: "双人套餐多少钱？",
    online: "0",
  });
  assert.doesNotMatch(m.events[1].payload.reply, /128/);
  assert.equal(m.events[2].payload.online, 0);
  const corrected = await a("save", { ...item, id, price: "99" });
  assert.match(corrected.events[1].payload.reply, /99.00/);
  const aged = await a("save", { ...item, id, expiry: "2001-01-01" });
  assert.doesNotMatch(aged.events[1].payload.reply, /99.00/);
  assert.match((await a("read", { view: s })).events[2].payload.reply, /128/);
  await a("remove", { id });
  assert.equal((await a("read")).items.length, 0);
  await a("report", { session: s2 }, 400);
  await a("stage", { session: s2, stage: 3 });
  const speech = {
    session: s2,
    method: "manual",
    content: "想看哪一个套餐？",
    request: crypto.randomUUID(),
  };
  await b("speech", speech, 400);
  await a("speech", { ...speech, at: 0 }, 400);
  await a("speech", speech);
  await a("speech", speech);
  await a("note", { session: s2, online: "17" });
  await a("note", { session: s2, content: "怎么预约？" });
  await a("note", { session: s2, content: "你好" });
  await eligibleEnd(a, s2);
  await b("report", { session: s2 }, 400);
  const draft = {
    source: s2,
    title: "下场测试",
    opening: "开场",
    test: "对比",
    check: "确认",
  };
  await b("savePlan", draft, 400);
  const saved = (await a("savePlan", draft)).plan;
  assert.equal(saved.source.id, s2);
  assert.equal((await b("read")).plan, null);
  await a("savePlan", draft, 400);
  await a("savePlan", { ...draft, title: "新主题", revision: saved.revision });
  assert.equal((await a("open")).plan.title, "新主题");
  console.log("PASS plans, ownership, conflict, reload");
  const fresh = {
    source: null,
    room: "123456",
    basis: "预报样本",
    slot: "2026-12-04T17:29:00+08:00",
    title: "海边场",
    opening: "开场白",
    check: "清单",
    test: "互动",
  };
  await b("savePlan", { ...fresh, slot: "非法时间" }, 400);
  await b("savePlan", fresh);
  const planned = (await b("open")).plan;
  assert.equal(planned.source.mode, "forecast");
  assert.equal(planned.source.started, fresh.slot);
  assert.equal(planned.source.room, fresh.room);
  assert.equal((await a("open")).plan.title, "新主题");
  console.log("PASS independent first plan");
  const report = await a("report", { session: s2 });
  assert.equal(report.samples, 2);
  assert.equal(report.host.segments, 1);
  assert.equal(report.host.prompts, 1);
  assert.equal(report.series[report.peak].speech.text, speech.content);
  assert.equal(report.series[report.low].speech, undefined);
  await a("speech", { ...speech, request: crypto.randomUUID() }, 400);
  assert.equal(report.comments, 3);
  assert.equal(report.questions, 2);
  assert.equal(report.series[report.low].online, 0);
  assert.equal(report.series[report.peak].stage, 3);
  assert.equal(report.stages[0].average, 17);
  assert.equal(report.pending.length, 2);
  const demo = await a("report", { session: s });
  assert.equal(demo.answered, 1);
  assert.equal(demo.matches[0].name, "双人套餐");
  const empty = (await a("start", { ...create, request: crypto.randomUUID() }))
    .view;
  await eligibleEnd(a, empty);
  assert.equal((await a("report", { session: empty })).peak, -1);
  console.log(
    "PASS reports, stage evidence, empty, active, isolation, answered, matches",
  );
  console.log(
    "PASS room, session, idempotency, ownership, materials, expiry, reply, history, actions, zero metrics",
  );
} finally {
  server.close();
  process.exitCode = process.exitCode || 0;
}
