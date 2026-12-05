import { createHash } from "node:crypto";

export class Fault extends Error {
  status: number;
  code: string;
  constructor(status: number, code: string, message: string) {
    super(message);
    this.status = status;
    this.code = code;
  }
}
export function ensure(
  ok: unknown,
  code: string,
  message: string,
  status = 400,
): asserts ok {
  if (!ok) throw new Fault(status, code, message);
}
export function uuid(x: unknown) {
  ensure(
    typeof x === "string" &&
      /^[a-f0-9]{8}(-[a-f0-9]{4}){3}-[a-f0-9]{12}$/.test(x),
    "INVALID_ID",
    "标识无效",
  );
  return x;
}
export function integer(x: unknown, min: number, max: number) {
  ensure(
    typeof x === "number" && Number.isSafeInteger(x) && x >= min && x <= max,
    "INVALID_NUMBER",
    "请核对时间、序号和范围",
  );
  return x;
}
export function text(x: unknown, max = 1000) {
  ensure(
    typeof x === "string" && !!x.trim() && x.length <= max && !x.includes("\0"),
    "INVALID_TEXT",
    "文字为空或超过长度限制",
  );
  return x.trim();
}
export function digest(x: unknown) {
  return createHash("sha256")
    .update(
      JSON.stringify(x, (_key, value) =>
        value && typeof value === "object" && !Array.isArray(value)
          ? Object.fromEntries(
              Object.keys(value)
                .sort()
                .map((key) => [key, value[key]]),
            )
          : value,
      ),
    )
    .digest("hex");
}
export type Policy = {
  minSeconds: number;
  maxSeconds: number;
  timeBasis: "collector_arrival" | "platform";
  model: boolean;
};
export function policy(value: unknown): Policy {
  const x = (value ?? {}) as Record<string, unknown>;
  ensure(
    x && typeof x === "object" && !Array.isArray(x),
    "INVALID_POLICY",
    "关联设置无效",
  );
  const minSeconds = integer(x.minSeconds ?? 0, 0, 299),
    maxSeconds = integer(x.maxSeconds ?? 60, 1, 300);
  ensure(
    minSeconds < maxSeconds,
    "INVALID_WINDOW",
    "回答结束范围必须大于开始范围",
  );
  ensure(
    x.timeBasis === undefined ||
      ["collector_arrival", "platform"].includes(String(x.timeBasis)),
    "INVALID_BASIS",
    "时间口径无效",
  );
  ensure(
    x.model === undefined || typeof x.model === "boolean",
    "INVALID_MODEL",
    "模型设置无效",
  );
  return {
    minSeconds,
    maxSeconds,
    timeBasis: (x.timeBasis ?? "collector_arrival") as Policy["timeBasis"],
    model: x.model === true,
  };
}
export type Interval = { start: number; end: number };
export function union(intervals: Interval[], lower = 0, upper = Infinity) {
  const rows = intervals
    .map((x) => ({
      start: Math.max(lower, x.start),
      end: Math.min(upper, x.end),
    }))
    .filter((x) => Number.isFinite(x.start + x.end) && x.end > x.start)
    .sort((a, b) => a.start - b.start);
  const merged: Interval[] = [];
  for (const row of rows) {
    const last = merged.at(-1);
    if (last && row.start <= last.end + 1)
      last.end = Math.max(last.end, row.end);
    else merged.push({ ...row });
  }
  return merged;
}
export function covered(intervals: Interval[], start: number, end: number) {
  return union(intervals, start, end).reduce((n, x) => n + x.end - x.start, 0);
}
export type Chunk = {
  seq: number;
  start_ms: number | string;
  samples: number;
  rate: number;
  sha256: string;
  uncertainty_ms: number;
};
export function manifest(chunks: Chunk[], last: number) {
  const found = new Set(chunks.map((x) => x.seq));
  const missing: number[] = [];
  for (let i = 0; i <= last; i++) if (!found.has(i)) missing.push(i);
  const spans = chunks.map((x) => ({
    start: Number(x.start_ms),
    end: Number(x.start_ms) + (x.samples / x.rate) * 1000,
  }));
  const sorted = [...spans].sort((a, b) => a.start - b.start);
  for (let i = 1; i < sorted.length; i++)
    ensure(
      sorted[i].start >= sorted[i - 1].end - 2,
      "AUDIO_OVERLAP",
      "音频块时间重叠，请检查设备时钟",
      409,
    );
  const ranges = union(spans);
  return {
    missing,
    ranges,
    coverageMs: covered(ranges, 0, Infinity),
    chunks: chunks.length,
    state: missing.length ? "partial" : "complete",
    lastSeq: last,
  };
}
export type Segment = {
  id: string;
  recording_id: string;
  start_ms: number;
  end_ms: number;
  text: string;
  words?: { start: number; end: number; word: string }[];
  quality?: Record<string, unknown>;
};
export type Question = {
  eventSeq: string;
  eventId: string;
  index: number;
  text: string;
  atMs: number;
  basis: string;
  uncertaintyMs: number | null;
  manualAnswered: boolean;
  intent: string;
};
const topics = [
  [
    "价格",
    /多少钱|价格|价钱|几块|贵不贵|优惠|折扣/,
    /元|块钱|价格|优惠|折|免费/,
  ],
  [
    "人数",
    /几个人|几人|两个人|三个人|四个人|几位|够吃|人数/,
    /人|位|够吃|双人/,
  ],
  ["预约", /预约|预订|提前订|需要订/, /预约|预订|提前|直接来|免预约/],
  ["营业", /几点|营业|开门|关门|打烊/, /点|营业|开门|打烊|晚上|上午/],
  ["停车", /停车|车位|停哪/, /停车|车位|免费|收费|路边/],
  ["交通", /怎么去|怎么走|地址|位置|公交|地铁/, /路|村|街|地址|导航|公交|地铁/],
  ["套餐", /套餐|包含|有什么|里面|菜品/, /套餐|鸡|肉|饭|菜|包含|包括/],
  [
    "使用规则",
    /退款|退吗|能退|过期|周末|节假日|堂食|外带/,
    /退|过期|周末|节假日|堂食|外带|可以|不能/,
  ],
] as const;
export function topic(q: string) {
  return topics.find((x) => x[1].test(q))?.[0] ?? "其他咨询";
}
export function questions(
  events: any[],
  started: number,
  p: Policy,
): Question[] {
  const result: Question[] = [];
  for (const e of events) {
    const content = String(e.payload.content ?? "").trim();
    if (
      !content ||
      !(
        /[?？]|吗|么|多少|几[点人位个]|能不能|可不可以|有没有|怎么|哪里|哪儿|价格|预约|停车/.test(
          content,
        ) ||
        (e.payload.intent &&
          !["互动", "问候", "咨询"].includes(e.payload.intent))
      )
    )
      continue;
    const timing = e.payload.timing ?? {};
    const capture = Number(timing.captured_at);
    let at = new Date(e.received).getTime(),
      basis = "server_received",
      uncertainty: number | null = null;
    if (p.timeBasis === "platform" && timing.source === "platform") {
      at = new Date(e.occurred).getTime();
      basis = "platform";
      // Platform timestamp precision does not establish cross-clock synchronization.
      uncertainty = null;
    } else if (
      p.timeBasis === "collector_arrival" &&
      Number.isSafeInteger(capture) &&
      timing.calibrated === true
    ) {
      at = capture;
      basis = "collector_arrival";
      uncertainty = Number.isFinite(timing.uncertainty_ms)
        ? timing.uncertainty_ms
        : null;
    }
    const parts = content
      .split(/[？?；;]/)
      .map((x) => x.trim())
      .filter(Boolean);
    for (const [index, q] of parts.entries())
      result.push({
        eventSeq: String(e.seq),
        eventId: e.event_id,
        index,
        text: q,
        atMs: at - started,
        basis,
        uncertaintyMs: uncertainty,
        manualAnswered: e.answered === true && e.payload.answerSource!=="volc_asr",
        intent: topic(q),
      });
  }
  return result;
}
export type Match = {
  status: "possible" | "direct" | "related" | "not_observed" | "unknown";
  completeness: "full" | "partial" | "deferred" | "unknown";
  evidence: {
    id: string;
    quote: string;
    startMs: number;
    endMs: number;
    recordingId: string;
  }[];
  latencyMs: number | null;
  reason: string;
  method: "rules" | "model" | "human";
  windowComplete: boolean;
  basis: string;
};
export function candidates(q: Question, segments: Segment[], p: Policy) {
  const start = q.atMs + p.minSeconds * 1000,
    end = q.atMs + p.maxSeconds * 1000;
  return segments.filter((s) => s.end_ms >= start && s.start_ms <= end);
}
export function rulesMatch(
  q: Question,
  segments: Segment[],
  coverage: Interval[],
  p: Policy,
  sessionEnd: number,
): Match {
  const start = q.atMs + p.minSeconds * 1000,
    end = q.atMs + p.maxSeconds * 1000;
  const windowComplete =
    end <= sessionEnd &&
    covered(coverage, start, end) >= end - start - 100 &&
    !candidates(q, segments, p).some(
      (s) => s.quality?.unclear || s.quality?.speaker === "mixed",
    );
  const base: Match = {
    status: windowComplete ? "not_observed" : "unknown",
    completeness: "unknown",
    evidence: [],
    latencyMs: null,
    reason: windowComplete
      ? "完整观察窗内未发现明确回应；可回听核对"
      : "观察窗不完整或存在录音缺口",
    method: "rules",
    windowComplete,
    basis: q.basis,
  };
  const t = topics.find((x) => x[0] === q.intent);
  const explicitLink = q.text.match(/([一二三四五六七八九十\d]+)号/)?.[1];
  const relevant = candidates(q, segments, p).filter(
    (s) =>
      t &&
      t[2].test(s.text) &&
      !s.quality?.unclear &&
      (!explicitLink ||
        !/([一二三四五六七八九十\d]+)号/.test(s.text) ||
        s.text.includes(explicitLink + "号")),
  );
  if (!relevant.length) return base;
  // Topic overlap is a candidate, never proof that the host answered this viewer.
  const s = relevant[0],
    inProgress = s.start_ms < q.atMs;
  return {
    ...base,
    status: inProgress ? "related" : "possible",
    completeness: /不清楚|不知道|确认一下|稍后|问一下/.test(s.text)
      ? "deferred"
      : "unknown",
    evidence: [
      {
        id: s.id,
        quote: s.text,
        startMs: s.start_ms,
        endMs: s.end_ms,
        recordingId: s.recording_id,
      },
    ],
    reason: inProgress
      ? "提问前已在讲解相关内容，未计为后续回答"
      : "时间与话题接近，需核对是否回应这条弹幕",
  };
}
function quoteSpan(s: Segment, quote: string) {
  const clean = (v: string) => v.replace(/[\\s\\p{P}\\p{S}]/gu, "");
  const words = s.words ?? [],
    target = clean(quote);
  let combined = "",
    positions: { from: number; to: number; start: number; end: number }[] = [];
  for (const w of words) {
    const part = clean(w.word);
    if (!part) continue;
    positions.push({
      from: combined.length,
      to: combined.length + part.length,
      start: w.start,
      end: w.end,
    });
    combined += part;
  }
  const at = combined.indexOf(target);
  const precise =
    !s.quality?.edited &&
    target.length > 0 &&
    at >= 0 &&
    combined.indexOf(target, at + 1) < 0;
  if (precise) {
    const first = positions.find((w) => w.to > at),
      last = positions.find((w) => w.to >= at + target.length);
    if (
      first &&
      last &&
      first.start >= s.start_ms - 2 &&
      last.end <= s.end_ms + 2
    )
      return { startMs: first.start, endMs: last.end, precise: true };
  }
  return { startMs: s.start_ms, endMs: s.end_ms, precise: false };
}
export function validateModelMatch(
  raw: any,
  q: Question,
  segments: Segment[],
  base: Match,
  p: Policy,
): Match {
  ensure(
    raw &&
      ["direct", "possible", "related", "not_observed", "unknown"].includes(
        raw.status,
      ),
    "MODEL_SCHEMA",
    "模型关联结构无效",
    502,
  );
  ensure(
    ["full", "partial", "deferred", "unknown"].includes(raw.completeness),
    "MODEL_SCHEMA",
    "模型完整度无效",
    502,
  );
  ensure(
    Array.isArray(raw.evidence) && raw.evidence.length <= 6,
    "MODEL_SCHEMA",
    "模型证据无效",
    502,
  );
  const evidence = raw.evidence
    .map((x: any) => {
      const s = segments.find((v) => v.id === x?.id);
      ensure(
        s &&
          typeof x.quote === "string" &&
          x.quote.trim() &&
          s.text.includes(x.quote),
        "MODEL_EVIDENCE",
        "模型引用不在原文中",
        502,
      );
      return {
        id: s.id,
        quote: x.quote,
        ...quoteSpan(s, x.quote),
        recordingId: s.recording_id,
      };
    })
    .sort((a: any, b: any) => a.startMs - b.startMs);
  ensure(
    !["direct", "possible", "related"].includes(raw.status) || evidence.length,
    "MODEL_EVIDENCE",
    "关联缺少证据",
    502,
  );
  ensure(
    !["not_observed", "unknown"].includes(raw.status) || !evidence.length,
    "MODEL_SCHEMA",
    "未观察到回答不能附确定口播",
    502,
  );
  let status = raw.status,
    latencyMs: number | null = null,
    reason = text(raw.reason, 300);
  if (status === "not_observed" && !base.windowComplete) status = "unknown";
  if (evidence.length) {
    const first = evidence[0],
      source = segments.find((s) => s.id === first.id)!;
    if (
      first.startMs < q.atMs + p.minSeconds * 1000 ||
      first.startMs > q.atMs + p.maxSeconds * 1000
    )
      status = "related";
    if (
      status === "direct" &&
      (source.quality?.unclear || source.quality?.speaker === "mixed")
    ) {
      status = "possible";
      reason += "；音轨不清或多人混音，需核对说话人";
    }
    // Word offsets are estimates. Edited text and ambiguous quotes have no response-time sample.
    if (
      status === "direct" &&
      first.precise &&
      q.uncertaintyMs !== null &&
      q.uncertaintyMs <= 2000 &&
      Number(source.quality?.uncertaintyMs ?? 60000) <= 2000
    )
      latencyMs = first.startMs - q.atMs;
  }
  return {
    ...base,
    status,
    completeness: raw.completeness,
    evidence,
    latencyMs,
    method: "model",
    reason,
  };
}
export function stats(matches: { question: Question; answer: Match }[]) {
  const statuses: Record<string, number> = {};
  for (const m of matches)
    statuses[m.answer.status] = (statuses[m.answer.status] ?? 0) + 1;
  const delays = matches
    .filter((x) => x.answer.status === "direct" && x.answer.latencyMs !== null)
    .map((x) => x.answer.latencyMs!)
    .sort((a, b) => a - b);
  const complete = matches.filter((x) => x.answer.windowComplete);
  return {
    questionUnits: matches.length,
    questionGroups: new Set(
      matches.map((m) => m.question.text.replace(/[\s\p{P}]/gu, "")),
    ).size,
    questionComments: new Set(matches.map((x) => x.question.eventSeq)).size,
    manualAnswered: matches.filter((x) => x.question.manualAnswered).length,
    statuses,
    completeWindows: complete.length,
    notObserved: complete.filter((x) => x.answer.status === "not_observed")
      .length,
    latencySamples: delays.length,
    medianMs: delays.length
      ? delays[Math.floor((delays.length - 1) / 2)]
      : null,
    p90Ms: delays.length ? delays[Math.ceil(delays.length * 0.9) - 1] : null,
  };
}
export function extractSummary(
  segments: Segment[],
  matches: { question: Question; answer: Match }[],
) {
  const blocks: {
    startMs: number;
    endMs: number;
    text: string;
    evidence: string[];
  }[] = [];
  for (const s of segments) {
    const key = Math.floor(s.start_ms / 300000),
      last = blocks.at(-1);
    if (last && Math.floor(last.startMs / 300000) === key) {
      last.endMs = Math.max(last.endMs, s.end_ms);
      last.evidence.push(s.id);
      if (last.text.length < 600)
        last.text += " " + s.text.slice(0, 600 - last.text.length);
    } else
      blocks.push({
        startMs: s.start_ms,
        endMs: s.end_ms,
        text: s.text.slice(0, 600),
        evidence: [s.id],
      });
  }
  const counts = new Map<string, number>();
  for (const m of matches)
    counts.set(m.question.intent, (counts.get(m.question.intent) ?? 0) + 1);
  return {
    mode: "extractive",
    overview:
      "已按时间整理全场讲解与问题。以下为原文摘录和规则统计，未进行生成式 AI 总结。",
    blocks,
    topics: [...counts]
      .sort((a, b) => b[1] - a[1])
      .map(([name, count]) => ({ name, count })),
    recommendations: [
      "回听待复核片段，确认问题是否得到回应。",
      "把本场未解决的高频问题带入下一场开场说明。",
    ],
    limitations: [
      "话题接近不等于已回答。",
      "口播中的经营信息仅代表主播表述，未核验真实性。",
    ],
  };
}
