import { test } from "node:test";
import assert from "node:assert/strict";
import { classifyEvents, type ChatEvent } from "./review-events.ts";
import {
  timelineRows,
  chaptersFor,
  readChapter,
  judge,
} from "./timeline-review.ts";
import { policy, rulesMatch, questions } from "./domain.ts";
const p = policy({ model: true });
const one = "您好，您想了解几号套餐的介绍？";
const two = "您好，您可以先说一下想了解的具体需求吗？";
const long = "谢谢您，现场房型、使用日期和预约条件还需要联系门店进一步核实。";
function chat(i: number, content: string, actor = "b", ms = 4000): ChatEvent {
  return {
    seq: String(i),
    event_id: String(i),
    kind: "chat",
    source: "dyhub",
    payload: { content, viewer: actor.repeat(64), nickname: "同名" },
    occurred: new Date(ms),
    received: new Date(ms),
    answered: false,
  };
}
const receipt = (body: string) => ({
  event_id: "1",
  status: "submitted",
  body,
  created: new Date(2000),
  updated: new Date(3000),
});
const origin = chat(1, "文昌鸡够几个人吃？", "a", 1000);
test("receipt scope, ambiguity, explicit viewer and confirmed staff", () => {
  const r = [
    receipt(one),
    receipt(two),
    { ...receipt(long), status: "failed", failure_reason: "text_limited" },
  ];
  const host = chat(7, "主播说明");
  host.kind = "staff_chat";
  host.payload.participantRole = "host";
  const rows = [
    origin,
    chat(2, one),
    chat(3, two),
    chat(4, long.slice(0, -2)),
    chat(5, "还在营业吗？"),
    chat(6, one, "d", 40000),
    host,
  ];
  const projected = classifyEvents(rows, r);
  assert.deepEqual(
    projected.map((e) => e.role),
    [
      "viewer",
      "assistant",
      "assistant",
      "suspected",
      "viewer",
      "viewer",
      "host",
    ],
  );
  assert.equal(projected[1].replyTo, "1");
  assert.equal(projected[3].replyTo, undefined);
  assert.equal(rows[1].role, undefined);
  assert.equal(
    classifyEvents([...rows, chat(8, one, "e")], r)[1].role,
    "viewer",
  );
  assert.equal(classifyEvents(rows, [])[1].role, "viewer");
  rows[1].payload.participantRole = "viewer";
  assert.equal(classifyEvents(rows, r)[1].role, "viewer");
  assert.equal(classifyEvents(rows, r)[3].role, "viewer");
});
const segs = [
  "文昌鸡够几个人吃？",
  "您问的是几号套餐呢？",
  "一号适合两个人。",
  "二号是四人餐。",
].map((text, i) => ({
  id: "seg" + i,
  text,
  recording_id: "recording",
  start_ms: [2000, 4000, 8000, 90000][i],
  end_ms: [2700, 5100, 9800, 91000][i],
}));
function input() {
  const [q] = questions([origin], 0, p);
  const pair = {
    question: q,
    answer: rulesMatch(q, segs, [{ start: 0, end: 100000 }], p, 100000),
  };
  const tl = timelineRows([origin], segs, [pair], 0, p);
  const [batch] = chaptersFor(tl.rows, 60);
  return { pair, tl, batch };
}
test("one timeline, one occurrence of each speech, only a real answer counts", () => {
  const { pair, tl, batch } = input();
  assert.equal(batch.length, 5);
  const run = (speech: string[], kind = "solved") =>
    judge({ speech, reason: "判断依据", kind }, batch[0], pair, batch, tl, p);
  assert.equal(run(["T1"]).interaction, "repeat");
  assert.equal(run(["T1", "T2"]).interaction, "clarify");
  assert.equal(run(["T1", "T2"]).status, "related");
  assert.equal(run(["T2", "T3"]).status, "direct");
  assert.equal(run(["T4"]).status, "related");
  assert.equal(run(["T2"], "deferred").latencyMs, null);
  assert.throws(() => run(["A3"]));
  assert.throws(() => run(["T99"]));
  const result = readChapter(
    {
      matches: [
        { id: "Q1", kind: "clarify", speech: ["T2"], reason: "确认套餐" },
      ],
      overview: "核对人数",
      findings: [{ text: "尚未明确答复", evidence: ["Q1", "T2"] }],
      recommendations: [],
    },
    batch,
    tl,
    p,
  );
  assert.deepEqual(result.chapter.findings[0].evidence, ["q:1:0", "seg1"]);
  assert.equal(result.fallback, 0);
  assert.equal(pair.answer.status, "related");
});
test("uncertain windows, evidence isolation and cross-boundary context", () => {
  const { pair, tl, batch } = input();
  const a = judge(
    { kind: "none", speech: [], reason: "无" },
    { ...batch[0], incomplete: true },
    pair,
    batch,
    tl,
    p,
  );
  assert.equal(a.status, "unknown");
  assert.equal(a.interaction, "unknown");
  assert.match(a.reason, /无法确认/);
  const result = readChapter(
    {
      matches: [{ id: "Q1", kind: "none", speech: [], reason: "无回应" }],
      overview: "保留可证实的内容。Q1完全无回应。主播漏答。",
      findings: [{ text: "这条提问未回复。", evidence: ["Q1"] }],
      recommendations: [],
    },
    [{ ...batch[0], incomplete: true }, ...batch.slice(1)],
    tl,
    p,
  );
  assert.match(result.chapter.overview, /保留可证实的内容。部分提问/);
  assert.doesNotMatch(result.chapter.overview, /Q1|无回应|漏答/);
  assert.match(result.chapter.findings[0].text, /无法判断/);
  assert.equal(result.fallback, 0);
  assert.throws(() =>
    judge(
      { kind: "solved", speech: ["T3"], reason: "越界" },
      batch[0],
      pair,
      batch.slice(0, 2),
      tl,
      p,
    ),
  );
  const rows = Array.from({ length: 99 }, (_, i) => ({
    id: "V" + (i + 1),
    at: i,
    text: "在看",
  })).concat(batch);
  const chapters = chaptersFor(rows, 60);
  assert.equal(chapters.length, 2);
  assert.equal(chapters[0].find((e) => e.id === "T3")?.contextOnly, true);
  assert(!chapters[0].some((e) => e.id === "T4"));
  assert.equal(
    chapters.flat().filter((e) => !e.contextOnly).length,
    rows.length,
  );
});
test("human corrections are locked; duplicate decisions don't overwrite a question", () => {
  const { pair, tl } = input();
  pair.answer.method = "human";
  const next = timelineRows([origin], segs, [pair], 0, p);
  const raw = {
    overview: "测试",
    matches: [{ id: "Q1", speech: ["T3"], kind: "solved", reason: "测试" }],
    findings: [],
    recommendations: [],
  };
  const before = structuredClone(pair.answer);
  readChapter(raw, next.rows, next, p);
  assert.deepEqual(before, pair.answer);
  const x = input();
  const out = readChapter(
    { ...raw, matches: [...raw.matches, ...raw.matches] },
    x.batch,
    x.tl,
    p,
  );
  assert.equal(out.fallback, 1);
  assert.equal(x.pair.answer.method, "rules");
});
