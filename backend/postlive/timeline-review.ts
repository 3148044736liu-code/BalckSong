import {
  ensure,
  validateModelMatch,
  type Match,
  type Question,
  type Policy,
  type Segment,
} from "./domain.ts";
import { validateSummary } from "./model.ts";
import { eventTime, type ChatEvent } from "./review-events.ts";

export const timelineInstruction =
  "按同场时间轴复盘，时间为距开播毫秒。T主播口播，M混音或不清，Q观众提问，V其他观众留言，H主播公屏，A副播公屏，S工作人员，X疑似副播。to指向原问题，公屏不能证明主播口头回答，X不能证明已发送。" +
  '返回{"matches":[{"id":"Q1","kind":"solved|partial|clarify|repeat|deferred|related|none|unknown","speech":["T2"],"reason":"简短依据"}],"overview":"概述和优先改进","findings":[{"focus":"观众需求|回答质量|待跟进|有效话术|流量观察","text":"发现","evidence":["Q1"]}],"recommendations":[{"text":"下场动作及验证方法","evidence":["Q1"]}]}。' +
  "每个未锁定Q恰好判断一次。结合前后文和同一商品的后续讲解判断，不能只按时间接近。只在回答窗口内明确给出观众所问的关键事实才算solved。复述为repeat，追问规格或几号套餐为clarify，未给出人数就不能算已解答，承诺稍后核实为deferred。仅答一部分用partial，已有讲解用related。仅公屏答复不算口播。" +
  "speech只引用本批真实T/M编号，最多3段；没回应填none，观察不足填unknown，两者speech填空数组。缺录或多人混音不作确定判断。locked是人工校对，勿改。" +
  "incomplete表示观察窗口缺失，未见明确口播时用unknown。仅有公屏回复用none或unknown，speech为空。概述勿列题号或漏答数，不得将无法判断写成漏答。" +
  "选至多5条发现和3条建议，每条引用1到3个本批真实编号。区分事实、推测和建议，流量只谈同期样本，不能推断成交。不得代拟承诺、臆测商家信息或把口播当作核实的经营事实。";
type Pair = { question: Question; answer: Match };
type Entry = {
  id: string;
  at: number;
  end?: number;
  text: string;
  to?: string;
  incomplete?: boolean;
  locked?: string;
  contextOnly?: boolean;
};
export type ReviewAnswer = Match & { interaction?: string };
export type PublicReply = {
  text: string;
  atMs: number;
  role: string;
  to?: string;
};
const prefixes = {
  host: "H",
  assistant: "A",
  viewer: "V",
  staff: "S",
  suspected: "X",
};
export function timelineRows(
  events: ChatEvent[],
  segments: Segment[],
  pairs: Pair[],
  start: number,
  p: Policy,
) {
  const rows: Entry[] = [],
    ids = new Map<string, string>(),
    speech = new Map<string, Segment>(),
    tasks = new Map<string, Pair>(),
    byEvent = new Map<string, string>();
  const publicRows: Record<string, PublicReply> = {},
    roles: Record<string, string> = {};
  for (const [i, s] of segments.entries()) {
    const id =
      (s.quality?.speaker === "mixed" || s.quality?.unclear ? "M" : "T") +
      (i + 1);
    rows.push({ id, at: s.start_ms, end: s.end_ms, text: s.text });
    ids.set(id, s.id);
    speech.set(id, s);
  }
  for (const [i, pair] of pairs.entries()) {
    const q = pair.question,
      id = "Q" + (i + 1),
      a = pair.answer;
    rows.push({
      id,
      at: q.atMs,
      text: q.text,
      ...(!a.windowComplete ? { incomplete: true } : {}),
      ...(a.method === "human"
        ? { locked: a.status + "/" + a.completeness }
        : {}),
    });
    ids.set(id, "q:" + q.eventSeq + ":" + q.index);
    tasks.set(id, pair);
    if (!byEvent.has(q.eventId)) byEvent.set(q.eventId, id);
  }
  let i = 0;
  for (const e of events) {
    if (byEvent.has(e.event_id)) continue;
    const role = e.role ?? "viewer",
      id = prefixes[role] + ++i,
      text = String(e.payload.content ?? "").trim();
    const at = eventTime(e, start, p),
      to = e.replyTo ? byEvent.get(e.replyTo) : undefined;
    if (!text) continue;
    rows.push({ id, at, text, ...(to ? { to } : {}) });
    const ref = "chat:" + e.seq;
    ids.set(id, ref);
    publicRows[ref] = {
      text,
      atMs: at,
      role,
      ...(to ? { to: ids.get(to) } : {}),
    };
    if (role !== "viewer") roles["e" + String(e.seq).padStart(20, "0")] = role;
  }
  rows.sort((a, b) => a.at - b.at);
  return { rows, ids, speech, tasks, publicRows, roles };
}
type Timeline = ReturnType<typeof timelineRows>;

// Disjoint core ranges. Only bounded context at a chapter boundary is repeated,
// never one copy of the same 60 seconds for each question.
export function chaptersFor(rows: Entry[], maxSeconds: number) {
  const chapters: Entry[][] = [];
  let base = 0;
  while (base < rows.length) {
    let end = base,
      size = 0,
      questions = 0;
    while (end < rows.length) {
      const row = rows[end],
        n = JSON.stringify(row).length + 1;
      ensure(
        n <= 13000,
        "MODEL_BUDGET",
        "单条记录超过复盘上限，未截断原文",
        413,
      );
      if (
        size + n > 13000 ||
        end - base >= 100 ||
        (row.id.startsWith("Q") && questions >= 30)
      )
        break;
      if (row.id.startsWith("Q")) questions++;
      size += n;
      end++;
    }
    const core = rows.slice(base, end);
    const until = Math.max(
      -1,
      ...core
        .filter((r) => r.id.startsWith("Q"))
        .map((r) => r.at + maxSeconds * 1000),
    );
    let next = end;
    for (; next < rows.length && rows[next].at <= until; next++) {
      const row = rows[next];
      if (!/^[TMHA]/.test(row.id)) continue;
      const extra = { ...row, contextOnly: true },
        n = JSON.stringify(extra).length + 1;
      if (size + n > 15800) break;
      core.push(extra);
      size += n;
    }
    if (next < rows.length && rows[next].at <= until) {
      for (let i = 0; i < end - base; i++)
        if (
          core[i].id.startsWith("Q") &&
          core[i].at + maxSeconds * 1000 >= rows[next].at
        )
          core[i] = { ...core[i], incomplete: true };
    }
    chapters.push(core);
    base = end;
  }
  return chapters;
}
const compact = (s: string) => s.replace(/[\s\p{P}]/gu, "");
function interactionKind(kind: string, q: Question, segments: Segment[]) {
  const text = segments.map((s) => s.text.trim()).join(" ");
  if (!segments.length) return kind;
  const rest = segments.filter((s) => compact(s.text) !== compact(q.text));
  if (!rest.length) return "repeat";
  const content = rest.map((s) => s.text.trim()).join(" ");
  if (
    /几号(?:的)?(?:链接|套餐)|哪(?:个|款|一款|一号)套餐|问的[是啥哪]|具体想了解/.test(
      content,
    ) &&
    !/(?:[零〇一二两三四五六七八九十百\d]+(?:到|至|[-~～])?)\s*(?:位|人|个大人|元|块)/.test(
      content,
    ) &&
    rest.every((s) => /[？?]|几号|哪款|哪一款|哪个套餐/.test(s.text))
  )
    return "clarify";
  if (
    (kind === "solved" || kind === "partial") &&
    rest.every((s) => /[?？]\s*$/.test(s.text))
  )
    return "clarify";
  if (
    kind === "solved" &&
    /几人|几个人|多少人|几位/.test(q.text) &&
    !/[一二两三四五六七八九十百\d双俩]\s*(?:个|口)?(?:人|位|大人|成人|小孩)|能吃|够吃|不够/.test(
      text,
    )
  )
    return "related";
  return kind;
}
export function judge(
  raw: any,
  entry: Entry,
  pair: Pair,
  batch: Entry[],
  tl: Timeline,
  p: Policy,
): ReviewAnswer {
  const q = pair.question;
  ensure(
    [
      "solved",
      "partial",
      "clarify",
      "repeat",
      "deferred",
      "related",
      "none",
      "unknown",
    ].includes(raw?.kind) &&
      Array.isArray(raw.speech) &&
      raw.speech.length <= 3,
    "MODEL_SCHEMA",
    "无效的回应类型",
    502,
  );
  const noProof = raw.kind === "none" || raw.kind === "unknown";
  ensure(
    noProof === !raw.speech.length,
    "MODEL_EVIDENCE",
    "回应和引用不匹配",
    502,
  );
  const refs: Segment[] = Array.from(new Set<string>(raw.speech)).map((id) => {
    const s = tl.speech.get(id);
    ensure(
      s && batch.some((v) => v.id === id),
      "MODEL_EVIDENCE",
      "口播引用不在本批",
      502,
    );
    return s;
  });
  const kind = interactionKind(raw.kind, q, refs);
  const inWindow = refs.filter(
    (s) =>
      s.start_ms >= q.atMs + p.minSeconds * 1000 &&
      s.start_ms <= q.atMs + p.maxSeconds * 1000,
  );
  const good = inWindow.filter(
    (s) =>
      !s.quality?.unclear &&
      s.quality?.speaker !== "mixed" &&
      compact(s.text) !== compact(q.text),
  );
  const solved =
    kind === "solved" &&
    good.length > 0 &&
    interactionKind(kind, q, good) === "solved";
  const chosen = solved ? good : refs;
  const status = solved
    ? "direct"
    : kind === "none"
      ? "not_observed"
      : kind === "unknown"
        ? "unknown"
        : kind === "solved" && inWindow.length
          ? "possible"
          : "related";
  const completeness = solved
    ? "full"
    : kind === "partial"
      ? "partial"
      : kind === "deferred"
        ? "deferred"
        : "unknown";
  const reason =
    kind === "clarify"
      ? "主播追问了具体需求，尚未给出明确答案。"
      : kind === "repeat"
        ? "主播复述了问题，尚未给出明确答案。"
        : !solved && kind === "solved"
          ? "口播时间或证据不足，不能确认完整回答。"
          : raw.reason;
  const answer = validateModelMatch(
    {
      status,
      completeness,
      reason,
      evidence: chosen.map((s) => ({ id: s.id, quote: s.text })),
    },
    q,
    chosen,
    {
      ...pair.answer,
      windowComplete: pair.answer.windowComplete && !entry.incomplete,
    },
    p,
  );
  if (answer.status === "unknown" && !answer.windowComplete)
    return {
      ...answer,
      interaction: "unknown",
      reason: "观察窗口未被录音完整覆盖，无法确认主播是否回答。",
    };
  return {
    ...answer,
    interaction:
      answer.status === "direct"
        ? "solved"
        : kind === "solved"
          ? "related"
          : kind,
  };
}
export function readChapter(out: any, batch: Entry[], tl: Timeline, p: Policy) {
  const local = new Set(batch.map((row) => row.id)),
    primary = batch.filter((row) => !row.contextOnly);
  const report = validateSummary(out, local);
  const outputs = Array.isArray(out?.matches) ? out.matches : [];
  let fallback = 0;
  for (const row of primary) {
    const pair = tl.tasks.get(row.id);
    if (!pair || pair.answer.method === "human") continue;
    const found = outputs.filter((a: any) => a?.id === row.id);
    try {
      ensure(found.length === 1, "MODEL_SCHEMA", "问题缺失或重复", 502);
      pair.answer = judge(found[0], row, pair, batch, tl, p);
    } catch (err: any) {
      if (
        !["MODEL_SCHEMA", "MODEL_EVIDENCE", "INVALID_TEXT"].includes(err?.code)
      )
        throw err;
      fallback++;
      if (pair.answer.method !== "rules")
        pair.answer = {
          ...pair.answer,
          status: "unknown",
          method: "rules",
          completeness: "unknown",
          latencyMs: null,
          evidence: [],
          reason: "缺少可核对的口播依据",
        };
    }
  }
  // Reconcile prose with validated decisions before expanding local references.
  const unknown = new Set(
    primary
      .filter((row) => tl.tasks.get(row.id)?.answer.status === "unknown")
      .map((row) => row.id),
  );
  const missed =
    /无回应|未回应|未回复|没有回应|未获回复|没有回答|未回答|未答复|无人回应|漏答|完全没答|未给出答复/;
  const internal = /\b[QTAVXMSH]\d+\b/;
  const warning = "部分提问缺少完整口播证据，无法判断主播是否回答。";
  const sentences = report.overview.split(/(?<=[。！？\n])/u);
  let warned = false;
  report.overview =
    sentences
      .map((line) => {
        if (!internal.test(line) && !(unknown.size && missed.test(line)))
          return line;
        if (!unknown.size || warned) return "";
        warned = true;
        return warning;
      })
      .join("")
      .trim() || "本段问答情况见逐条判定。";
  for (const item of [...report.findings, ...report.recommendations]) {
    if (
      item.evidence.some((id: string) => unknown.has(id)) &&
      missed.test(item.text)
    )
      item.text = warning;
    else if (internal.test(item.text))
      item.text = item.text.replace(/\b[QTAVXMSH]\d+\b/g, (id: string) =>
        id.startsWith("Q") ? "该提问" : "该片段",
      );
    item.evidence = item.evidence.map((id: string) => tl.ids.get(id)!);
  }
  return {
    chapter: {
      startMs: primary[0].at,
      endMs: Math.max(...primary.map((r) => r.end ?? r.at)),
      ...report,
    },
    fallback,
  };
}
