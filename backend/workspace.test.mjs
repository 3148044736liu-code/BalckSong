import { createApp } from "./server.ts";
import assert from "node:assert/strict";
assert.equal(process.env.TIDE_DB, "tide_copilot_test");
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
  await a("end", { session: s });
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
  await a("remove", { id });
  assert.equal((await a("read")).items.length, 0);
  await a("report", { session: s2 }, 400);
  await a("stage", { session: s2, stage: 3 });
  await a("note", { session: s2, online: "17" });
  await a("note", { session: s2, content: "怎么预约？" });
  await a("note", { session: s2, content: "你好" });
  await a("end", { session: s2 });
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
  const report = await a("report", { session: s2 });
  assert.equal(report.samples, 2);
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
  await a("end", { session: empty });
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
