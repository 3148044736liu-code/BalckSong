import type { PoolClient } from "pg";

// Both clocks belong to PostgreSQL. An echo can precede the receipt, but never the dispatch.
// A competing receipt for the latest eligible echo can still arrive three seconds later.
const early = "interval '3 seconds'", late = "interval '5 seconds'";
const sameEcho = `
  e.session_id=r.session_id AND e.source='dyhub' AND e.kind='staff_chat'
  AND e.payload @> '{"participantRole":"assistant","replyBodyExact":true}'
  AND e.payload->>'participantEvidence' IN ('collector','bound_uid','session_actor')
  AND e.event_id<>r.event_id AND e.payload->>'content'=r.body
  AND e.received BETWEEN greatest(r.echo_started_at,r.updated-${early}) AND r.updated+${late}`;
type Trigger = { event: string } | { reply: string };

// Both callers hold the same session lock. Whichever fact arrives second sees the first.
export async function scheduleReplyEcho(c: PoolClient, session: string, trigger: Trigger) {
  const byEvent = "event" in trigger;
  await c.query(
    `UPDATE desktop_replies r SET echo_check_at=r.updated+${late}+${early} FROM events e
     WHERE r.session_id=$1 AND ${byEvent ? "e.event_id=$2" : "r.id=$2"}
       AND r.status='submitted' AND r.attempt_id IS NOT NULL AND r.echo_started_at IS NOT NULL
       AND r.echo_check_at IS NULL AND ${sameEcho}
       AND r.updated BETWEEN e.received-${late} AND e.received+${early}`,
    [session, byEvent ? trigger.event : trigger.reply],
  );
}

export async function finishReplyAttempt(c: PoolClient, session: string, id: string,
  attempt: string, state: string, reason: string | null) {
  await c.query("SELECT id FROM sessions WHERE id=$1 FOR UPDATE", [session]);
  if (state === "submitted") {
    // Advance only a confirmed attempt. Repeated or late receipts cannot move the cursor twice.
    const advanced = await c.query(
      `WITH plan AS (
         SELECT r.id,r.event_id,
           CASE WHEN r.mode='manual' THEN 'manualReplyPart' ELSE 'publicReplyPart' END AS cursor_key,
           CASE WHEN r.mode='manual' THEN e.payload->'manualReplyParts' ELSE e.payload->'publicReplyParts' END AS parts,
           CASE WHEN r.mode='manual' THEN (e.payload->>'manualReplyPart')::int ELSE (e.payload->>'publicReplyPart')::int END + 1 AS next
         FROM desktop_replies r JOIN events e USING(session_id,event_id)
         WHERE r.session_id=$1 AND r.id=$2 AND r.attempt_id=$3 AND r.status='inflight')
       UPDATE desktop_replies r SET body=p.parts->>p.next,status='queued',attempt_id=NULL,
         failure_reason=NULL,echo_check_at=NULL,echo_started_at=clock_timestamp(),created=clock_timestamp(),updated=clock_timestamp()
       FROM plan p WHERE p.id=r.id AND p.next < jsonb_array_length(p.parts)
       RETURNING r.event_id,p.cursor_key,p.next`,[session,id,attempt]);
    if (advanced.rowCount) {
      const part=advanced.rows[0];
      await c.query("UPDATE events SET payload=payload||$3::jsonb WHERE session_id=$1 AND event_id=$2",
        [session,part.event_id,{[part.cursor_key]:part.next}]);
      return;
    }
  }
  const saved = await c.query(
    `UPDATE desktop_replies SET status=$4,failure_reason=$5,
       echo_started_at=CASE WHEN $4 IN ('submitted','unknown') THEN updated END,updated=clock_timestamp()
     WHERE session_id=$1 AND id=$2 AND attempt_id=$3 AND status='inflight'`,
    [session, id, attempt, state, reason],
  );
  if (saved.rowCount && state === "submitted") await scheduleReplyEcho(c, session, { reply: id });
}

// Only new, paired tasks enter the durable due index. Lock sessions before taking a fresh
// snapshot of the two evidence sets, in the same order as capture, receipts and manual undo.
export async function settleReplyEchoes(c: PoolClient) {
  const due = await c.query(
    `SELECT r.id FROM desktop_replies r JOIN sessions s ON s.id=r.session_id
     WHERE r.echo_check_at<=statement_timestamp() ORDER BY r.echo_check_at,r.id
     LIMIT 32 FOR UPDATE OF s SKIP LOCKED`,
  );
  if (!due.rowCount) return;
  await c.query(
    `WITH pairs AS (
       SELECT r.session_id,r.event_id,r.id,r.body,min(e.event_id) AS echo,min(e.received) AS seen
       FROM desktop_replies r JOIN events e ON ${sameEcho}
       WHERE r.id=ANY($1::uuid[]) AND r.status='submitted' AND r.echo_started_at IS NOT NULL
       GROUP BY r.id HAVING count(*)=1
     ), answered AS (
       UPDATE events q SET answered=true,payload=q.payload||jsonb_build_object(
          'answerSource','assistant_echo','answeredAt',p.seen,'replyEchoEventId',p.echo)
       FROM pairs p WHERE q.session_id=p.session_id AND q.event_id=p.event_id AND q.kind='chat'
         AND q.source='dyhub' AND q.payload->>'participantRole'='viewer'
         AND NOT q.answered AND NOT coalesce((q.payload->>'ignored')::boolean,false)
         AND q.payload->>'answerSource' IS DISTINCT FROM 'manual'
         AND NOT EXISTS (
           SELECT 1 FROM desktop_replies x WHERE x.session_id=p.session_id AND x.id<>p.id AND x.body=p.body
             AND x.status IN ('submitted','inflight','unknown')
             AND x.updated BETWEEN p.seen-interval '15 seconds' AND p.seen+interval '15 seconds'
             AND (x.echo_started_at IS NULL OR x.echo_started_at<=p.seen)
             AND ((x.status='submitted' AND x.updated BETWEEN p.seen-${late} AND p.seen+${early})
               OR (x.status='inflight' AND x.updated<=p.seen) OR x.status='unknown')
         )
     ) UPDATE desktop_replies SET echo_check_at=NULL WHERE id=ANY($1::uuid[])`,
    [due.rows.map(row => row.id)],
  );
}
