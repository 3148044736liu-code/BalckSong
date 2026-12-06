import { publicDraftFor, publicParts } from "./public-reply-budget.ts";
import { conditions, freshForecast, village, villageVersion } from "./local-guide.ts";
import { sceneInput, type SceneInput } from "./scene-reply.ts";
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
      ...(p.agentPublic?.policy==="answer-or-skip" ? {publicDecision:"skip",agentAnswer:null} : {}),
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
  const reviewed = !p.blocked && !p.viewerRecall && p.priority !== "P0";
  const publicItems=reviewed ? k.items.map(r=>r.price!=null && (!r.expiry || r.spec?.provisional)
    ? {...r,price:null} : r) : k.items;
  const selected = suggestion({...k,items:publicItems}, p.content, p.context);
  const basis = p.agentPublic?.basis ?? p.adviceBasis ?? "";
  const source=p.forecastEvidence;
  const currentForecast=()=>reviewed && !!basis && !!source && k.options.common &&
    source.updated===k.weather?.updated && freshForecast(source.updated);
  const packet:SceneInput = sceneInput(p.content, selected, p.context, publicItems, k.options);
  if(reviewed){
    packet.公屏决策=true;
    packet.通识可用=k.options.common;
    packet.输出位置="直播公屏";
    packet.核定事实=basis;
    packet.答复状态="由智能体按资料和常识判断";
    packet.待确认=[];
    if(!packet.核定事实){
      // Supply approved context even if the lightweight classifier found no item IDs.
      const bounded=(v:string)=>v.length>220 ? v.slice(0,218)+"（节选）" : v;
      const available=k.options.merchant ? publicItems.filter(r=>r.valid && r.category!=="服务话术" &&
        r.category!=="村庄资料" && (!r.spec?.provisional || !r.expiry)) : [];
      const ranked=[...available.filter(r=>selected.ids.includes(r.id)),...available.filter(r=>!selected.ids.includes(r.id))];
      packet.有效资料=ranked.slice(0,12).map((r,i)=>({序号:i+1,名称:bounded(r.name),描述:bounded(r.detail),编号:r.spec?.link,
        标价:r.price!=null && r.expiry ? Number(r.price):undefined,人数:r.spec?.people,口味:r.spec?.flavor}));
      const add=(name:string,detail:string)=>packet.有效资料.push({序号:packet.有效资料.length+1,名称:name,描述:detail,
        编号:undefined,标价:undefined,人数:undefined,口味:undefined});
      if(k.options.common){
        for(const [name,detail] of Object.entries(village)) add(villageVersion+" · "+name,detail);
        for(const day of ["今天","明天"]){
          const sky=conditions(day+"能看到晚霞吗",k.weather,Date.now(),true);
          const air=conditions(day+"天气怎么样",k.weather,Date.now());
          if(air.summary || sky.outlook) add("荣山寮预报 · "+day,[air.summary,sky.outlook].filter(Boolean).join(" "));
        }
      }
    }
  }
  if (reviewed) {
    if (basis) {
      packet.核定事实=basis;
      // This basis was retrieved for the current question. Do not dilute it with unrelated menu rows.
      packet.有效资料=currentForecast() ? [{序号:1,名称:"荣山寮预报",描述:basis,
        编号:undefined,标价:undefined,人数:undefined,口味:undefined}] : [];
      packet.答复状态="可直接答";
      packet.待确认=[];
    }
    Object.assign(packet,{输出位置:"直播公屏"});
  }
  const forecastReply = () => ({
    scene:selected.scene, choice:{intents:selected.intents,style:"直接" as const,follow:0},
    reply:basis, route:"采用已核实预报", validated:true, publicDecision:"grounded" as const,
    usedForecast:true, citedNames:[source.reference], usage:null,
  });
  let response;
  try {
    response = await complete(p.content, selected.brief, [], transport, p.contextNote, false, packet);
  } catch (error) {
    if (!currentForecast()) throw error;
    response = forecastReply();
  }
  if (currentForecast() && (!("publicDecision" in response) || response.publicDecision!=="grounded" || !response.validated)) {
    response = {...forecastReply(),usage:response.usage};
  }
  if(reviewed && ((source && !currentForecast()) || !("publicDecision" in response) || response.publicDecision==="skip" ||
      !response.validated || !response.reply || !publicParts(response.reply).length)){
    return {...selected,state:"ready",adviceVersion:k.version,publicDecision:"skip",agentAnswer:null,brief:"",reply:"",
      skipReason:"助手已跳过，未发公屏",autoReplyHint:"助手已跳过，留给主播决定是否回应。",
      voiceRoute:"智能体跳过",usage:response.usage};
  }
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
  const brief = reviewed ? publicDraftFor([reply]) : publicDraftFor([reply, scene === selected.scene ? evidenceDraft : null]);
  return {
    ...selected,
    ...(reviewed ? {modelDraft:reply, adviceVersion:k.version, publicDecision:"publicDecision" in response ? response.publicDecision : "skip"} : {}),
    ...(p.agentPublic && !negative && (response.route==="豆包撰写" || response.route==="采用已核实预报") &&
        (reviewed || p.agentPublic.basis || selected.reference || /[？?]$/u.test(reply)) ? {
      agentAnswer:{text:reply,proof:p.agentPublic.proof,version:k.version,
        forecast:!!source || ("usedForecast" in response && response.usedForecast)},
      ...(reviewed && "publicDecision" in response ? {publicDecision:response.publicDecision,publicPlanLocked:"agent",
        publicReplyParts:publicParts(reply),publicReplyPart:0}:{}),
    } : {}),
    scene,
    priority: negative ? "P0" : selected.priority,
    reference:
      currentForecast() ? source.reference : reviewed && "publicDecision" in response && response.publicDecision==="general" ? "模型通识" :
      reviewed && "citedNames" in response && response.citedNames?.length ? response.citedNames.join("；") :
      negative && !selected.reference
        ? selected.policyVersion + " · 服务反馈"
        : selected.reference,
    missing:
      reviewed && response.validated ? [] : negative && !selected.missing.length
        ? ["门店跟进反馈"]
        : selected.missing,
    status: negative ? "需人工核实" : reviewed && response.validated ? "可直接答" : selected.status,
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
      ...(!row.payload.blocked && row.payload.priority!=="P0" ? {publicDecision:"skip",agentAnswer:null,
        brief:"",reply:"",autoReplyHint:"智能体未完成判断，本条未发公屏。"}:{}),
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
      `WITH live AS MATERIALIZED (SELECT * FROM sessions WHERE id=$4 FOR UPDATE),
 recorded AS (UPDATE events e SET payload=e.payload||$2::jsonb
 FROM live s,spaces a
 WHERE e.seq=$1 AND e.payload->>'job'=$3 AND ${audienceEvent}
 AND s.id=e.session_id AND a.id=s.owner AND s.ended IS NULL AND NOT e.answered
 AND a.ai_enabled AND NOT coalesce((e.payload->>'ignored')::boolean,false)
 RETURNING e.session_id,e.event_id,e.payload,e.received,s.mode,s.auto_reply_mode),
 sent AS (INSERT INTO desktop_replies(session_id,event_id,mode,body,evidence,minimum_mode,proof_key)
 SELECT session_id,event_id,'auto',payload->'publicReplyParts'->>0,(payload->'agentPublic'->>'evidence')::uuid,
 coalesce(payload->'agentPublic'->>'tier','auto'),payload->'agentPublic'->>'proof' FROM recorded
 WHERE mode='dyhub' AND (auto_reply_mode='auto' OR (auto_reply_mode='smart' AND payload->'agentPublic'->>'tier'='smart')) AND received>clock_timestamp()-interval '45 seconds'
 AND payload->'agentPublic'->>'policy'='answer-or-skip' AND NOT coalesce((payload->'agentPublic'->>'revoked')::boolean,false)
 AND payload->>'publicDecision' IN ('general','grounded')
 AND payload->'agentAnswer'->>'proof'=payload->'agentPublic'->>'proof'
 AND length(payload->'publicReplyParts'->>0)>0
 ON CONFLICT DO NOTHING RETURNING id)
 SELECT event_id FROM recorded`,
      [row.seq, patch, job,row.session_id],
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
