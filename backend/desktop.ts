import { fitsCommentEditor, fitsPublicReply, publicParts } from "./public-reply-budget.ts";
import { request } from "node:http";
import { source } from "./collector.ts";
import type { PoolClient } from "pg";
import { knowledge } from "./workspace.ts";
import { viewerRecall } from "./dialogue.ts";
import { publicCurrency } from "./voice-policy.ts";
import { hash, isGreeting } from "./agent.ts";
import { automaticDecision, factCategory, sensitive } from "./auto-reply.ts";
import { roomChoices } from "./room-sync.ts";

export function deviceRequest(path: string, payload?: object): Promise<any> {
  const target = source();
  if (
    !target ||
    typeof target !== "object" ||
    typeof target.managed !== "string"
  )
    return Promise.resolve(null);
  const socketPath = target.managed;
  return new Promise((resolve) => {
    const req = request(
      {
        socketPath,
        path,
        method: payload ? "POST" : "GET",
        signal: AbortSignal.timeout(payload ? 9500 : 1800),
      },
      (res) => {
        let body = "";
        res.on("error", () => resolve(null));
        res.on("data", (chunk) => {
          if (body.length < 8192) body += chunk;
        });
        res.on("end", () => {
          try {
            resolve(res.statusCode === 200 ? JSON.parse(body) : null);
          } catch {
            resolve(null);
          }
        });
      },
    );
    req.on("error", () => resolve(null));
    req.end(payload ? JSON.stringify(payload) : undefined);
  });
}

export { factCategory } from "./auto-reply.ts";

// Preserve the original two-field lookup for callers that only ask hours or address.
export async function verifiedFact(c: PoolClient, owner: string, question: string) {
  if (!factCategory(question)) return null;
  const { fact } = await automaticDecision(c, owner, question, "smart");
  return fact ? { id: fact.id, text: fact.text } : null;
}

async function manualHint(c: PoolClient, session: string, event: string, reason: string) {
  await c.query(
    "UPDATE events SET payload=jsonb_set(payload,'{autoReplyHint}',to_jsonb($3::text)) WHERE session_id=$1 AND event_id=$2 AND kind='chat'",
    [session, event, reason],
  );
}

function canAutoReply(priority: string, content: string, mode: string) {
  return priority !== "P3" || (mode === "auto" && typeof content === "string" &&
    isGreeting(content.normalize("NFKC").replace(/\s/gu,"")));
}
// Use the viewer's stored, time-bounded question history for both enqueue and revalidation.
async function eventDecision(c: PoolClient, owner: string, p: any, mode: "auto" | "smart"): Promise<Awaited<ReturnType<typeof automaticDecision>>> {
  const recall = viewerRecall(p.content, p.viewer ? p.context?.turns : undefined);
  if (recall !== undefined) {
    if (!recall || !p.viewer || sensitive(recall)) return {fact:null, reason:"缺少可公开复述的本人提问。"};
    return {fact:{id:null, minimum:"smart" as const, proof:hash(["viewer-recall",p.viewer,recall]),text:recall}};
  }
  const previous = p.viewer && Array.isArray(p.context?.turns) ? p.context.turns.at(-1) : undefined;
  const decision = await automaticDecision(c, owner, p.content, mode, Date.now(), typeof previous === "string" ? previous : undefined,
    {priority:p.priority, intent:p.intent, seed:p.context?.greetingSeed});
  const plan=p.agentPublic;
  if (mode==="auto" && plan?.policy==="answer-or-skip" && plan.open && p.agentAnswer &&
      plan.proof===hash(["public-review",p.content,p.version])) {
    return {fact:{id:null,minimum:"auto" as const,proof:plan.proof,text:p.agentAnswer.text}};
  }
  return decision;
}
export async function queueAutomatic(c: PoolClient, s: any, id: string, p: any) {
  const mode = s.auto_reply_mode ?? (s.auto_replies ? "smart" : "off");
  if (s.mode !== "dyhub" || s.ended || !roomChoices(s.owner).includes(s.room) ||
      p.blocked || p.ignored || p.participantRole === "host" || p.participantRole === "assistant") return;
  const mayDispatch = (mode === "auto" || mode === "smart") &&
    (mode === "auto" || p.group === id) && canAutoReply(p.priority,p.content,mode);
  if (p.state === "queued" && p.version && p.priority !== "P0") {
    // Retrieval is independent of the selector. Only agentPublic authorizes delivery.
    const source = await eventDecision(c,s.owner,p,"auto");
    const fact = source.fact && !source.fact.conversational ? source.fact : null;
    const smartFact = mode === "smart" && mayDispatch && fact?.minimum === "smart"
      ? (await eventDecision(c,s.owner,p,"smart")).fact : null;
    const permit = mayDispatch && !sensitive(p.content.normalize("NFKC")) &&
      (mode === "auto" || (smartFact && smartFact.proof === fact?.proof));
    const patch = {
      adviceBasis: fact?.text ?? null,
      ...(fact?.forecastEvidence ? {forecastEvidence:fact.forecastEvidence} : {}),
      ...(permit ? {agentPublic:{policy:"answer-or-skip",tier:mode,open:!fact,
        proof:fact?.proof ?? hash(["public-review",p.content,p.version]),basis:fact?.text??null,evidence:fact?.id??null}} : {}),
    };
    await c.query("UPDATE events SET payload=payload||$3::jsonb WHERE session_id=$1 AND event_id=$2",[s.id,id,patch]);
    return;
  }
  if (!mayDispatch) return;
  const decision = await eventDecision(c, s.owner, p, mode);
  const noAnswer=mode==="auto" && decision.fact?.conversational && !isGreeting(p.content.normalize("NFKC").replace(/\s/gu,""));
  if (!decision.fact || p.priority === "P0" || noAnswer) {
    if(mode==="auto") await c.query("UPDATE events SET payload=payload||$3::jsonb WHERE session_id=$1 AND event_id=$2",
      [s.id,id,{publicDecision:"skip"}]);
    await manualHint(c, s.id, id, decision.reason ?? "需主播确认：" + (p.missing?.join("、") || "服务或订单情况"));
    return;
  }
  const fact = decision.fact;
  const inserted = await c.query(
    "INSERT INTO desktop_replies(session_id,event_id,mode,body,evidence,minimum_mode,proof_key) VALUES($1,$2,'auto',$3,$4,$5,$6) ON CONFLICT DO NOTHING",
    [s.id, id, fact.parts?.[0] ?? fact.text, fact.id, fact.minimum, fact.proof],
  );
  if (inserted.rowCount && fact.parts && fact.parts.length > 1) {
    await c.query("UPDATE events SET payload=payload||$3::jsonb WHERE session_id=$1 AND event_id=$2", [
      s.id, id, { publicReplyParts: fact.parts, publicReplyPart: 0 },
    ]);
  }
}
export async function claim(c: PoolClient, s: any) {
  // Workspace catalogue writes take the owner lock before touching a session.
  // Hold that same lock order until the dispatch decision commits.
  await c.query("SELECT id FROM spaces WHERE id=$1 FOR SHARE", [s.owner]);
  const live = (
    await c.query(
      "SELECT ended,mode,room,auto_reply_mode FROM sessions WHERE id=$1 AND owner=$2 FOR UPDATE",
      [s.id, s.owner],
    )
  ).rows[0];
  if (!live || live.ended || live.mode !== "dyhub" || live.room !== s.room ||
      !roomChoices(s.owner).includes(live.room)) return null;
  await c.query(
    "UPDATE desktop_replies SET status='unknown',updated=now() WHERE session_id=$1 AND status='inflight' AND updated < now()-interval '15 seconds'",
    [s.id],
  );
  await c.query(
    "UPDATE desktop_replies SET status='expired',updated=now() WHERE session_id=$1 AND status='queued' AND created < now()-interval '45 seconds'",
    [s.id],
  );
  const next = (
    await c.query(
      "SELECT r.*,e.payload,e.answered,(e.source<>'dyhub' OR e.kind<>'chat' OR e.event_id IN (SELECT event_id FROM tide_legacy_staff($1))) AS staff_or_nonchat FROM desktop_replies r JOIN events e USING(session_id,event_id) WHERE r.session_id=$1 AND r.status='queued' AND NOT (r.mode='auto' AND e.payload ? 'agentPublic' AND NOT (e.payload ? 'publicPlanLocked') AND e.payload->>'state' IN ('queued','running') AND r.created>now()-interval '11 seconds') AND NOT EXISTS (SELECT 1 FROM desktop_replies x WHERE x.session_id=r.session_id AND (x.status='inflight' OR (x.status='queued' AND x.echo_started_at > now()-interval '8 seconds') OR (x.status IN ('submitted','unknown') AND x.updated > now()-interval '8 seconds'))) ORDER BY (r.mode='manual') DESC,r.created LIMIT 1 FOR UPDATE OF r",
      [s.id],
    )
  ).rows[0];
  if (!next) return null;
  if (next.staff_or_nonchat) {
    await c.query("UPDATE desktop_replies SET status='cancelled',updated=now() WHERE id=$1", [next.id]);
    return null;
  }
  if (!fitsCommentEditor(next.body)) {
    await c.query("UPDATE desktop_replies SET status='cancelled',failure_reason='invalid_text',updated=now() WHERE id=$1", [next.id]);
    return null;
  }
  if (next.mode === "auto") {
    const p = next.payload;
    const eligible = (live.auto_reply_mode === "auto" || live.auto_reply_mode === "smart") && !next.answered && !p.ignored && !p.blocked &&
      (live.auto_reply_mode === "auto" || p.group === next.event_id) && p.priority !== "P0" && canAutoReply(p.priority,p.content,live.auto_reply_mode) &&
      p.participantRole !== "host" && p.participantRole !== "assistant" &&
      !(live.auto_reply_mode === "smart" && next.minimum_mode === "auto");
    const decision = eligible ? await eventDecision(c, s.owner, p, live.auto_reply_mode) : null;
    const fact = decision?.fact;
    // Pre-migration jobs carried just one merchant id and the exact hours/address body.
    const sameProof = next.proof_key != null
      ? fact?.proof === next.proof_key
      : !!next.evidence && !!factCategory(p.content);
    const authored=p.agentAnswer;
    let useAgent = false;
    if (fact && sameProof && (live.auto_reply_mode==="auto" || (p.agentPublic?.tier==="smart" && next.minimum_mode==="smart")) && authored?.proof===fact.proof &&
        typeof authored.text==="string" && authored.text.trim() && authored.text.length<=280 &&
        (!p.publicPlanLocked || p.publicPlanLocked==="agent")) {
      const current=await knowledge(c,s.owner);
      const age=Date.now()-Date.parse(current.weather?.updated??"");
      useAgent=current.options.ai && current.version===authored.version &&
        (!authored.forecast || (age >= -300000 && age <= 10800000));
    }
    const authoredParts=useAgent ? publicParts(authored.text) : [];
    useAgent=useAgent && authoredParts.length>0 && authoredParts.every(fitsPublicReply);
    const planned = useAgent ? authoredParts : fact?.parts ?? (fact ? [fact.text] : []);
    const stored = p.publicReplyParts ?? [next.body];
    const index = p.publicReplyPart ?? 0;
    const firstChoice=p.agentPublic && !p.publicPlanLocked && index===0;
    const matchesPlan=firstChoice || (JSON.stringify(stored)===JSON.stringify(planned) && planned[index]===next.body);
    if (!fact || !sameProof || fact.id !== next.evidence || !matchesPlan || !planned.length ||
        (p.publicPlanLocked==="agent" && !useAgent)) {
      await c.query(
        "UPDATE desktop_replies SET status='cancelled',failure_reason='evidence_changed',updated=now() WHERE id=$1",
        [next.id],
      );
      if (eligible) await manualHint(c, s.id, next.event_id, decision?.reason ?? "资料版本或正文已变化，请按最新资料确认后回复。");
      return null;
    }
    if (firstChoice) {
      next.body=planned[0];
      await c.query("UPDATE desktop_replies SET body=$2 WHERE id=$1",[next.id,next.body]);
      await c.query("UPDATE events SET payload=payload||$3::jsonb WHERE session_id=$1 AND event_id=$2",[
        s.id,next.event_id,{publicReplyParts:planned,publicReplyPart:0,publicPlanLocked:useAgent?"agent":"basis"},
      ]);
    }
  }
  next.body = publicCurrency(next.body);
  const claimed = await c.query(
    "UPDATE desktop_replies SET status='inflight',body=$2,attempt_id=gen_random_uuid(),failure_reason=NULL,updated=now() WHERE id=$1 RETURNING attempt_id",
    [next.id,next.body],
  );
  next.attempt_id = claimed.rows[0].attempt_id;
  return next;
}
export const ownerByDigest =
  "SELECT id FROM spaces WHERE digest=$1 OR id=(SELECT owner FROM workspace_devices WHERE digest=$1)";
