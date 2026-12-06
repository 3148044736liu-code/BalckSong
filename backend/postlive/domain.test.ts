import { test } from "node:test";
import assert from "node:assert/strict";
import {
  policy,
  manifest,
  covered,
  union,
  questions,
  rulesMatch,
  validateModelMatch,
  stats,
} from "./domain.ts";
import { eventTiming } from "../event-time.ts";
const p = policy({});
const q = {
  eventSeq: "1",
  eventId: "e1",
  index: 0,
  text: "套餐多少钱",
  atMs: 10000,
  basis: "collector_arrival",
  uncertaintyMs: 100,
  manualAnswered: false,
  intent: "价格",
};
const s = {
  id: "segment",
  recording_id: "rec",
  start_ms: 18000,
  end_ms: 22000,
  text: "这份套餐一百六十八元。",
};
test("window validation and independent coverage preserve missing time", () => {
  assert.throws(() => policy({ minSeconds: 60, maxSeconds: 10 }));
  assert.throws(() => policy({ maxSeconds: Infinity }));
  assert.deepEqual(
    union([
      { start: 10, end: 20 },
      { start: 0, end: 15 },
      { start: 30, end: 40 },
    ]),
    [
      { start: 0, end: 20 },
      { start: 30, end: 40 },
    ],
  );
  assert.equal(
    covered(
      [
        { start: 0, end: 20 },
        { start: 30, end: 40 },
      ],
      0,
      40,
    ),
    30,
  );
  const m = manifest(
    [
      {
        seq: 0,
        start_ms: 0,
        samples: 160000,
        rate: 16000,
        sha256: "a",
        uncertainty_ms: 50,
      },
      {
        seq: 2,
        start_ms: 20000,
        samples: 160000,
        rate: 16000,
        sha256: "b",
        uncertainty_ms: 50,
      },
    ],
    2,
  );
  assert.deepEqual(m.missing, [1]);
  assert.equal(m.coverageMs, 20000);
  assert.equal(m.state, "partial");
  assert.throws(() =>
    manifest(
      [
        {
          seq: 0,
          start_ms: 0,
          samples: 160000,
          rate: 16000,
          sha256: "a",
          uncertainty_ms: 0,
        },
        {
          seq: 1,
          start_ms: 1000,
          samples: 160000,
          rate: 16000,
          sha256: "b",
          uncertainty_ms: 0,
        },
      ],
      1,
    ),
  );
});
test("topic overlap remains possible; nearby unrelated speech is not an answer", () => {
  assert.equal(
    rulesMatch(q, [s], [{ start: 0, end: 90000 }], p, 90000).status,
    "possible",
  );
  assert.equal(
    rulesMatch(
      q,
      [{ ...s, text: "欢迎刚进来的朋友。" }],
      [{ start: 0, end: 90000 }],
      p,
      90000,
    ).status,
    "not_observed",
  );
  assert.equal(
    rulesMatch(q, [], [{ start: 0, end: 20000 }], p, 90000).status,
    "unknown",
  );
  assert.equal(
    rulesMatch(q, [], [{ start: 0, end: 90000 }], p, 30000).status,
    "unknown",
  );
  assert.equal(
    rulesMatch(
      q,
      [{ ...s, start_ms: 8000 }],
      [{ start: 0, end: 90000 }],
      p,
      90000,
    ).status,
    "related",
  );
});
test("source clocks retain milliseconds; suggestions and manual marks are not audio evidence", () => {
  const started = 1700000000000,
    e = {
      seq: "9007199254740993",
      event_id: "e",
      occurred: new Date(started + 5000),
      received: new Date(started + 6000.123),
      answered: true,
      payload: {
        content: "多少钱？可以预约吗？",
        intent: "价格",
        reply: "建议价格168元",
        timing: {
          captured_at: started + 5123,
          calibrated: true,
          uncertainty_ms: 80,
        },
      },
    };
  const qs = questions([e], started, p);
  assert.equal(qs.length, 2);
  assert.equal(qs[0].atMs, 5123);
  assert.equal(qs[0].eventSeq, e.seq);
  const platform = questions(
    [e],
    started,
    policy({ timeBasis: "platform" }),
  )[0];
  assert.equal(platform.basis, "server_received");
  assert.equal(platform.uncertaintyMs, null);
  assert.equal(
    rulesMatch(qs[0], [], [{ start: 0, end: 90000 }], p, 90000).status,
    "not_observed",
  );
});
test("model evidence must exist and quote actual text; complete windows exclude censoring", () => {
  const base = rulesMatch(q, [s], [{ start: 0, end: 90000 }], p, 90000);
  const valid = {
    status: "direct",
    completeness: "full",
    reason: "回应价格",
    evidence: [{ id: s.id, quote: s.text }],
  };
  assert.equal(validateModelMatch(valid, q, [s], base, p).latencyMs, null);
  assert.throws(() =>
    validateModelMatch(
      { ...valid, evidence: [{ id: "another", quote: s.text }] },
      q,
      [s],
      base,
      p,
    ),
  );
  assert.throws(() =>
    validateModelMatch(
      { ...valid, evidence: [{ id: s.id, quote: "这份只要一元" }] },
      q,
      [s],
      base,
      p,
    ),
  );
  const metrics = stats([
    { question: q, answer: base },
    {
      question: q,
      answer: { ...base, status: "unknown", windowComplete: false },
    },
  ]);
  assert.equal(metrics.questionComments, 1);
  assert.equal(metrics.completeWindows, 1);
  assert.equal(metrics.latencySamples, 0);
});
test("untrusted timing is bounded and old clients degrade without invented precision", () => {
  assert.equal(eventTiming(undefined), undefined);
  assert.equal(eventTiming({ captured_at: Infinity }), undefined);
  const now = Date.now();
  assert.equal(
    eventTiming(
      {
        source: "platform",
        precision_ms: 1000,
        captured_at: now,
        uncertainty_ms: 60,
        calibrated: true,
      },
      now,
    )?.calibrated,
    true,
  );
  assert.equal(
    eventTiming(
      {
        source: "platform",
        precision_ms: 1,
        captured_at: now + 70000,
        uncertainty_ms: 1,
        calibrated: true,
      },
      now,
    ),
    undefined,
  );
});

test("quoted word onset drives latency; mixed tracks and edited words cannot invent precision", () => {
  const segment = {
    ...s,
    text: "欢迎大家，这份套餐一百六十八元。",
    start_ms: 8000,
    words: [
      { word: "欢迎大家", start: 8000, end: 9500 },
      { word: "这份套餐", start: 18000, end: 19000 },
      { word: "一百六十八元", start: 19000, end: 22000 },
    ],
    quality: { uncertaintyMs: 100 },
  };
  const base = rulesMatch(q, [segment], [{ start: 0, end: 90000 }], p, 90000);
  const raw = {
    status: "direct",
    completeness: "full",
    reason: "回答价格",
    evidence: [{ id: s.id, quote: "这份套餐一百六十八元" }],
  };
  assert.equal(validateModelMatch(raw, q, [segment], base, p).latencyMs, 8000);
  assert.equal(
    validateModelMatch(
      raw,
      q,
      [{ ...segment, quality: { ...segment.quality, edited: true } }],
      base,
      p,
    ).latencyMs,
    null,
  );
  assert.equal(
    validateModelMatch(
      raw,
      q,
      [{ ...segment, quality: { ...segment.quality, speaker: "mixed" } }],
      base,
      p,
    ).status,
    "possible",
  );
});

test("unclear or mixed audio cannot produce a definite unobserved answer", () => {
  assert.equal(
    rulesMatch(
      q,
      [{ ...s, text: "无法辨认", quality: { unclear: true } }],
      [{ start: 0, end: 90000 }],
      p,
      90000,
    ).status,
    "unknown",
  );
});
