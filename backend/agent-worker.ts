import { publicDraftFor, publicParts } from "./public-reply-budget.ts";
import { sceneInput } from "./scene-reply.ts";
import { db, knowledge, suggestion } from "./workspace.ts";
import { complete, model, promptVersion } from "./doubao.ts";
import { setTimeout as delay } from "node:timers/promises";
import { bindings } from "./bindings.ts";
import { pathToFileURL } from "node:url";
import type { QueryResultRow } from "pg";

async function load(owner: string) {
  const c = await db.connect();
  try {
    return await knowledge(c, owner);
  } finally {
    c.release();
  }
}
async function run(row: QueryResultRow, transport: typeof fetch) {
  const p = row.payload;
  const k = await load(row.owner);
  if (
    !k.options.ai ||
    k.version !== p.version ||
    row.ended ||
    row.answered ||
    p.ignored
  )
    return {
      state: "rules",
      voiceRoute: "规则建议",
      skipReason: "配置或场次已变化，或弹幕已处理",
    };
  return writeSceneReply(k, p, transport);
}

export async function writeSceneReply(
  k: Awaited<ReturnType<typeof knowledge>>,
  p: QueryResultRow,
  transport = fetch,
) {
  // Undated legacy prices are never public evidence. Keep the published menu details.
  const publicItems=p.agentPublic ? k.items.map(r=>r.price!=null && (!r.expiry || r.spec?.provisional)
    ? {...r,price:null} : r) : k.items;
  const selected = suggestion({...k,items:publicItems}, p.content, p.context);
  const packet = sceneInput(p.content, selected, p.context, publicItems, k.options);
  if (p.agentPublic) {
    if (typeof p.agentPublic.basis==="string") {
      packet.核定事实=p.agentPublic.basis;
      // This basis was retrieved for the current question. Do not dilute it with unrelated menu rows.
      packet.有效资料=[];
      packet.答复状态="可直接答";
      packet.待确认=[];
    }
    Object.assign(packet,{输出位置:"直播公屏"});
  }
  const response = await complete(
    p.content,
    selected.brief,
    [],
    transport,
    p.contextNote,
    false,
    packet,
  );
  const scene = "scene" in response ? response.scene : selected.scene;
  const negative = scene === "负面反馈";
  const evidenceDraft = packet.核定事实;
  const reply =
    negative &&
    response.route.includes("采用核实") &&
    selected.scene !== "负面反馈"
      ? "很抱歉让您有这样的体验。可以在平台私信店铺，说说当时遇到了什么，我们帮您跟进。"
      : response.reply;
  // Prefer a complete, grounded short version when the model runs long.
  const authored=response.route==="豆包撰写" && !negative;
  const brief = publicDraftFor(p.content, [reply, authored ? publicParts(reply)[0] : null,
    scene === selected.scene ? evidenceDraft : null]);
  return {
    ...selected,
    ...(p.agentPublic && !negative && response.route==="豆包撰写" &&
        (p.agentPublic.basis || selected.reference || /[？?]$/u.test(reply)) ? {
      agentAnswer:{text:reply,proof:p.agentPublic.proof,version:k.version},
    } : {}),
    scene,
    priority: negative ? "P0" : selected.priority,
    reference:
      negative && !selected.reference
        ? selected.policyVersion + " · 服务反馈"
        : selected.reference,
    missing:
      negative && !selected.missing.length
        ? ["门店跟进反馈"]
        : selected.missing,
    status: negative ? "需人工核实" : selected.status,
    intents: [...new Set([...selected.intents, ...response.choice.intents])],
    choice: response.choice,
    reply: brief,
    brief,
    evidenceDraft,
    voiceRoute: authored || brief === reply ? response.route : "采用核实短答",
    skipReason: null,
    state: "ready",
    usage: response.usage,
  };
}

const audienceEvent = `e.kind='chat' AND NOT EXISTS (
  SELECT 1 FROM tide_legacy_staff(e.session_id) staff WHERE staff.event_id=e.event_id
)`;

export async function step(transport: typeof fetch = fetch) {
  const job = crypto.randomUUID();
  const {
    rows: [row],
  } = await db.query(
    `WITH candidate AS (
 SELECT e.seq, e.payload->>'state'='running' AS recovered FROM events e
 WHERE ${audienceEvent} AND e.payload->>'state' IN ('queued','running')
 AND (e.payload->>'state'='queued' OR (e.payload->>'claimed')::bigint<$1)
 ORDER BY e.payload->>'priority',e.seq LIMIT 1 FOR UPDATE OF e SKIP LOCKED
 ) UPDATE events e SET payload=e.payload||jsonb_build_object('state','running','job',$2::text,'claimed',$3::bigint)
 FROM candidate t,sessions s WHERE e.seq=t.seq AND s.id=e.session_id
 RETURNING t.recovered,e.seq,e.payload,e.session_id,e.answered,s.owner,s.ended`,
    [Date.now() - 12000, job, Date.now()],
  );
  if (!row) return false;
  let patch;
  try {
    if (row.recovered) throw Error("expired");
    patch = await run(row,transport);
  } catch (error) {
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
 WHERE e.seq=$1 AND e.payload->>'job'=$3 AND ${audienceEvent}
 AND s.id=e.session_id AND a.id=s.owner AND s.ended IS NULL AND NOT e.answered
 AND a.ai_enabled AND NOT coalesce((e.payload->>'ignored')::boolean,false)`,
      [row.seq, patch, job],
    )
    .then(async (r) => {
      if (!r.rowCount)
        await db.query(
          `UPDATE events e SET payload=e.payload||'{"state":"rules"}'
           WHERE e.seq=$1 AND e.payload->>'job'=$2 AND ${audienceEvent}`,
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
