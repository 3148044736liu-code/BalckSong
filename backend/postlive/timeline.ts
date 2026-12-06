import type { Pool } from "pg";
import { ensure } from "./domain.ts";

const pageSize = 100;

// Both streams use milliseconds from session start. Keep the clock source on
// each row so delayed or uncalibrated chat is distinguishable from speech.
const timelineQuery = `
WITH staff AS MATERIALIZED (
  SELECT * FROM tide_legacy_staff($2)
), event_times AS (
  SELECT e.seq, e.kind, e.payload, s.started, staff.participant_role AS legacy_role,
    CASE WHEN e.kind = 'speech' OR e.source IN ('manual','demo','dyhub-replay','ocr') THEN 'recorded'
         WHEN e.payload #>> '{timing,calibrated}' = 'true'
          AND (e.payload #>> '{timing,captured_at}') ~ '^[0-9]{13}$' THEN 'collector'
         WHEN e.payload #>> '{timing,source}' = 'platform' THEN 'platform'
         ELSE 'received' END AS clock,
    e.occurred, e.received
  FROM sessions s JOIN events e ON e.session_id=s.id
  LEFT JOIN staff ON staff.event_id=e.event_id
  WHERE s.owner=$1 AND s.id=$2 AND e.kind IN ('speech','chat','staff_chat')
    AND nullif(btrim(e.payload->>'content'),'') IS NOT NULL
), event_rows AS (
  SELECT 'e'||lpad(seq::text,20,'0') AS key,
    CASE WHEN clock='collector' THEN (payload #>> '{timing,captured_at}')::bigint
         WHEN clock='received' THEN floor(extract(epoch FROM received)*1000)::bigint
         ELSE floor(extract(epoch FROM occurred)*1000)::bigint END
       - floor(extract(epoch FROM started)*1000)::bigint AS at_ms,
    NULL::bigint AS end_ms,
    CASE WHEN kind='speech' THEN 'host'
         WHEN kind='staff_chat' THEN CASE WHEN payload->>'participantRole' IN ('host','assistant') THEN payload->>'participantRole' ELSE 'staff' END
         ELSE coalesce(legacy_role, 'viewer') END AS role,
    CASE WHEN kind='speech' THEN 'speech' ELSE 'chat' END AS channel,
    CASE WHEN kind='speech' THEN '' ELSE coalesce(payload->>'nickname','') END AS speaker,
    payload->>'content' AS text, clock, NULL::uuid AS segment, NULL::integer AS revision,
    false AS edited, false AS unclear
  FROM event_times
), speech_rows AS (
  SELECT 's'||t.id::text AS key, t.start_ms AS at_ms, t.end_ms,
    CASE WHEN t.quality->>'speaker'='mixed' OR r.source='mixed' THEN 'mixed' ELSE 'host' END AS role,
    'speech' AS channel, '' AS speaker, t.text, 'asr' AS clock, t.id AS segment,
    t.revision, coalesce(t.quality->>'edited'='true',false) AS edited,
    coalesce(t.quality->>'unclear'='true',false) AS unclear
  FROM post_segments t JOIN post_recordings r ON r.id=t.recording_id AND r.asr_revision=t.asr_revision
  WHERE t.owner=$1 AND t.session_id=$2 AND btrim(t.text)<>''
), combined AS (
  SELECT * FROM event_rows UNION ALL SELECT * FROM speech_rows
)
SELECT * FROM combined
WHERE ($3::bigint IS NULL OR (at_ms, key COLLATE "C") > ($3::bigint, $4::text COLLATE "C"))
  AND ($5::text='' OR strpos(lower(text),lower($5))>0 OR strpos(lower(speaker),lower($5))>0)
ORDER BY at_ms, key COLLATE "C" LIMIT 101
`;

export async function sessionTimeline(
  db: Pool,
  owner: string,
  session: string,
  params: URLSearchParams,
) {
  const search = (params.get("q") ?? "").trim();
  ensure(
    search.length <= 100 && !search.includes("\0"),
    "INVALID_SEARCH",
    "搜索词最多 100 字",
  );
  const after = params.get("after");
  const cursor = after?.match(
    /^(-?\d{1,16}):(e\d{20}|s[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12})$/,
  );
  ensure(
    after === null || (cursor && Number.isSafeInteger(Number(cursor[1]))),
    "INVALID_CURSOR",
    "翻页位置无效",
  );
  const { rows } = await db.query(timelineQuery, [
    owner,
    session,
    cursor?.[1] ?? null,
    cursor?.[2] ?? "",
    search,
  ]);
  const items = rows.slice(0, pageSize).map((r) => ({
    key: r.key,
    atMs: Number(r.at_ms),
    endMs: r.end_ms === null ? null : Number(r.end_ms),
    role: r.role,
    channel: r.channel,
    speaker: r.speaker,
    text: r.text,
    clock: r.clock,
    segment: r.segment,
    revision: r.revision,
    edited: r.edited,
    unclear: r.unclear,
  }));
  const last = items.at(-1);
  return {
    items,
    next: rows.length > pageSize && last ? last.atMs + ":" + last.key : null,
  };
}
