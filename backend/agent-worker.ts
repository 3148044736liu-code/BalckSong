import { db, knowledge, suggestion } from "./workspace.ts";
import { complete, model, promptVersion } from "./doubao.ts";
import { setTimeout as delay } from "node:timers/promises";
import { bindings } from "./bindings.ts";
import { pathToFileURL } from "node:url";
import type { QueryResultRow } from "pg";

const cache = new Map<
  string,
  { until: number; request: ReturnType<typeof complete> }
>();
let failures = 0,
  cooldown = 0;
function shared(key: string, fn: () => ReturnType<typeof complete>) {
  const now = Date.now();
  for (const [id, row] of cache) if (row.until < now) cache.delete(id);
  const hit = cache.get(key);
  if (hit) return { request: hit.request, cached: true };
  if (cooldown > now) throw Error("cooldown");
  const request = fn();
  cache.set(key, { until: now + 30000, request });
  return { request, cached: false };
}
async function load(owner: string) {
  const c = await db.connect();
  try {
    return await knowledge(c, owner);
  } finally {
    c.release();
  }
}
async function run(row: QueryResultRow) {
  const p = row.payload;
  const k = await load(row.owner);
  if (
    !k.options.ai ||
    k.version !== p.version ||
    row.ended ||
    row.answered ||
    p.ignored ||
    Date.now() - p.groupStart >= 30000
  )
    return {
      state: "rules",
      voiceRoute: "规则建议",
      skipReason: "配置或场次已变化，或问题已过实时窗口",
    };
  const facts = k.options.merchant
    ? k.items
        .filter(
          (r) =>
            r.valid && ["门店信息", "使用规则", "环境"].includes(r.category),
        )
        .map((r) => r.name)
    : [];
  const key = JSON.stringify([
    row.owner,
    row.session_id,
    p.version,
    p.group,
    p.baseKey,
    p.content,
    p.contextNote,
  ]);
  const { request, cached } = shared(key, () =>
    complete(
      p.content,
      p.brief,
      facts,
      fetch,
      p.contextNote,
      p.intent === "口味反馈",
    ),
  );
  const { choice, reply, usage, route } = await request;
  failures = 0;
  // Re-resolve from server data. The model cannot supply a price, a link or an unrestricted answer.
  const result = suggestion(k, p.content, p.context, choice);
  const safe =
    p.intent !== "咨询" ||
    p.status === "可直接答" ||
    p.status === "需追问" ||
    p.priority === "P0" ||
    p.status === "需实时查询" ||
    p.ids.length > 0;
  const selected = safe ? suggestion(k, p.content, p.context) : result;
  if (!safe && choice.intents.length && choice.intents[0] !== "互动")
    selected.intent = choice.intents[0];
  if (!safe && choice.fact && p.intent === "咨询" && !result.ids.length) {
    const r = k.items.find((item) => item.name === choice.fact && item.valid);
    if (r && !/元|折|库存|余位|\d{7}/.test(r.detail)) {
      selected.reply = selected.brief = r.detail;
      selected.ids = [r.id];
      selected.reference = r.name + " · 商家确认 · " + r.updated.toISOString();
      selected.status = "可直接答";
      selected.missing = [];
    }
  }
  const evidenceDraft = selected.brief;
  const usable = reply && evidenceDraft === p.brief && p.brief.length <= 650;
  if (usable) selected.reply = selected.brief = reply;
  if (
    selected.status === "可直接答" &&
    !selected.followup &&
    ["商品", "套餐", "人数", "预约"].includes(selected.intent)
  )
    selected.followup = result.followup;
  return {
    ...selected,
    intents: [
      ...new Set([
        ...selected.intents,
        ...choice.intents.filter((x) => x !== "互动" && x !== "咨询"),
      ]),
    ],
    choice,
    evidenceDraft,
    voiceRoute: usable ? route : "豆包分类 · 采用资料原话",
    skipReason: null,
    state: "ready",
    usage: cached ? { model, promptVersion, cached: true } : usage,
  };
}

export async function step() {
  const job = crypto.randomUUID();
  const {
    rows: [row],
  } = await db.query(
    `WITH candidate AS (
 SELECT e.seq, payload->>'state'='running' AS recovered FROM events e WHERE payload->>'state' IN ('queued','running')
 AND (payload->>'state'='queued' OR (payload->>'claimed')::bigint<$1)
 ORDER BY payload->>'priority',seq LIMIT 1 FOR UPDATE SKIP LOCKED
 ) UPDATE events e SET payload=e.payload||jsonb_build_object('state','running','job',$2::text,'claimed',$3::bigint)
 FROM candidate t,sessions s WHERE e.seq=t.seq AND s.id=e.session_id
 RETURNING t.recovered,e.seq,e.payload,e.session_id,e.answered,s.owner,s.ended`,
    [Date.now() - 12000, job, Date.now()],
  );
  if (!row) return false;
  let patch;
  try {
    if (row.recovered) throw Error("expired");
    patch = await run(row);
  } catch (error) {
    if (++failures >= 3) {
      cooldown = Date.now() + 20000;
      failures = 0;
    }
    patch = {
      state: "failed",
      voiceRoute: "规则建议",
      skipReason: "豆包调用未完成",
      usage: {
        model,
        promptVersion,
        ms: Date.now() - row.payload.claimed,
        reason:
          error instanceof Error && /^HTTP \d{3}$/.test(error.message)
            ? error.message
            : error instanceof SyntaxError
              ? "invalid_json"
              : error instanceof Error &&
                  [
                    "schema",
                    "truncated",
                    "empty_output",
                    "expired",
                    "cooldown",
                  ].includes(error.message)
                ? error.message
                : error instanceof Error &&
                    ["TimeoutError", "AbortError"].includes(error.name)
                  ? "timeout"
                  : "unavailable",
      },
    };
  }
  await db
    .query(
      `UPDATE events e SET payload=e.payload||$2::jsonb FROM sessions s,spaces a
 WHERE seq=$1 AND payload->>'job'=$3 AND s.id=e.session_id AND a.id=s.owner AND s.ended IS NULL AND NOT e.answered
 AND a.ai_enabled AND NOT coalesce((e.payload->>'ignored')::boolean,false)`,
      [row.seq, patch, job],
    )
    .then(async (r) => {
      if (!r.rowCount)
        await db.query(
          "UPDATE events SET payload=payload||'{\"state\":\"rules\"}' WHERE seq=$1 AND payload->>'job'=$2",
          [row.seq, job],
        );
    });
  return true;
}
async function loop() {
  for (;;) {
    try {
      if (!(await step())) await delay(350);
    } catch {
      console.error("agent: queue unavailable");
      await delay(2500);
    }
  }
}
if (
  process.argv[1] &&
  import.meta.url === pathToFileURL(process.argv[1]).href
) {
  if (!process.env.ARK_API_KEY || !bindings().size)
    throw Error("Missing agent configuration");
  await Promise.all([loop(), loop()]);
}
