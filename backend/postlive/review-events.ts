import type { Pool } from "pg";
import type { Policy } from "./domain.ts";
import { ensure } from "./domain.ts";

export type PublicRole =
  "viewer" | "host" | "assistant" | "staff" | "suspected";
export type ChatEvent = {
  seq: string;
  event_id: string;
  occurred: Date;
  received: Date;
  source: string;
  kind: string;
  payload: Record<string, any>;
  answered: boolean;
  legacy?: string;
  role?: PublicRole;
  replyTo?: string;
};
type Receipt = {
  event_id: string;
  body: string;
  status: string;
  failure_reason?: string;
  updated: Date;
  created: Date;
};

export function eventTime(e: ChatEvent, start: number, p: Policy) {
  const timing = e.payload.timing ?? {};
  const at = Number(timing.captured_at);
  if (
    p.timeBasis === "collector_arrival" &&
    timing.calibrated === true &&
    Number.isSafeInteger(at)
  )
    return at - start;
  if (p.timeBasis === "platform" && timing.source === "platform")
    return e.occurred.getTime() - start;
  return e.received.getTime() - start;
}
function known(e: ChatEvent): PublicRole {
  const role = e.legacy ?? e.payload.participantRole;
  if (role === "host" || role === "assistant") return role;
  return e.kind === "staff_chat" ? "staff" : "viewer";
}
// An outgoing receipt is evidence about one occurrence, never an account-wide ban.
// A text-limited attempt is not proof of delivery. Keep it separate and visible.
export function classifyEvents(source: ChatEvent[], receipts: Receipt[]) {
  const events: ChatEvent[] = source.map((e) => ({ ...e, role: known(e) }));
  const byId = new Map(events.map((e) => [e.event_id, e]));
  const eligible = events.filter(
    (e) =>
      e.source === "dyhub" &&
      e.role !== "host" &&
      e.role !== "staff" &&
      !e.payload.excludedParticipantRoles?.includes?.("assistant") &&
      typeof e.payload.content === "string" &&
      (e.role === "assistant" || !e.payload.participantRole),
  );
  const byText = new Map<string, ChatEvent[]>();
  for (const e of eligible) {
    const text = e.payload.content;
    if (!byText.has(text)) byText.set(text, []);
    byText.get(text)!.push(e);
  }
  const exact = new Map<ChatEvent, Receipt[]>(),
    seen = new Map<string, Set<string>>();
  const actor = (e: ChatEvent) =>
    typeof e.payload.viewer === "string" &&
    /^[a-f0-9]{64}$/.test(e.payload.viewer)
      ? e.payload.viewer
      : "";
  function within(e: ChatEvent, r: Receipt, late: number) {
    const origin = byId.get(r.event_id);
    if (
      !origin ||
      e.event_id === r.event_id ||
      e.received < origin.received ||
      (actor(e) && actor(e) === actor(origin))
    )
      return false;
    return [e.received, e.occurred].every(
      (d) =>
        d.getTime() >= r.created.getTime() - 1000 &&
        d.getTime() >= r.updated.getTime() - 3000 &&
        d.getTime() <= r.updated.getTime() + late,
    );
  }
  for (const r of receipts) {
    if (r.status !== "submitted") continue;
    const rows = (byText.get(r.body) ?? []).filter((e) => within(e, r, 5000));
    if (rows.length !== 1) continue;
    exact.set(rows[0], [...(exact.get(rows[0]) ?? []), r]);
  }
  for (const [e, rs] of exact) {
    if (rs.length !== 1 || !actor(e) || rs[0].body.trim().length < 12) continue;
    if (!seen.has(actor(e))) seen.set(actor(e), new Set());
    seen.get(actor(e))!.add(rs[0].body);
  }
  const limited = new Map<ChatEvent, Receipt[]>();
  for (const r of receipts) {
    if (r.status !== "failed" || r.failure_reason !== "text_limited") continue;
    const candidates: ChatEvent[] = [];
    for (
      let n = Math.max(24, Math.ceil(r.body.length * 0.8));
      n < r.body.length;
      n++
    ) {
      for (const e of byText.get(r.body.slice(0, n)) ?? []) {
        if (
          !exact.has(e) &&
          within(e, r, 15000) &&
          (seen.get(actor(e))?.size ?? 0) >= 2
        )
          candidates.push(e);
      }
    }
    if (candidates.length === 1)
      limited.set(candidates[0], [...(limited.get(candidates[0]) ?? []), r]);
  }
  for (const e of eligible) {
    const rows = exact.get(e) ?? limited.get(e);
    if (rows?.length !== 1) continue;
    if (
      e.role === "assistant" ||
      (exact.has(e) && (seen.get(actor(e))?.size ?? 0) >= 2)
    ) {
      e.role = "assistant";
      e.replyTo = rows[0].event_id;
    } else if (
      rows[0].body.trim().length >= 12 &&
      (limited.has(e) || actor(e))
    ) {
      e.role = "suspected";
    }
  }
  return events;
}
export async function reviewEvents(
  db: Pool,
  owner: string,
  sid: string,
  watermark: string,
) {
  const features = (
    await db.query(
      "SELECT to_regprocedure('tide_legacy_staff(uuid)') IS NOT NULL as legacy, to_regclass('desktop_replies') IS NOT NULL as replies",
    )
  ).rows[0];
  const legacy = features.legacy
    ? "LEFT JOIN tide_legacy_staff($2) l ON l.event_id=e.event_id"
    : "";
  const rows = await db.query(
    "SELECT e.seq,e.event_id,e.occurred,e.received,e.source,e.kind,e.payload,e.answered," +
      (features.legacy ? "l.participant_role" : "NULL") +
      " AS legacy FROM events e JOIN sessions s ON s.id=e.session_id " +
      legacy +
      " WHERE s.owner=$1 AND s.id=$2 AND e.kind IN ('chat','staff_chat') AND e.seq<=$3 ORDER BY e.occurred,e.seq LIMIT 50001",
    [owner, sid, watermark],
  );
  ensure(
    rows.rows.length <= 50000,
    "EVENT_LIMIT",
    "本场弹幕超过本批分析上限，请分批处理",
  );
  const receipts = features.replies
    ? (
        await db.query(
          "SELECT r.event_id,r.body,r.status,r.failure_reason,r.created,r.updated FROM desktop_replies r JOIN sessions s ON s.id=r.session_id WHERE s.owner=$1 AND s.id=$2 AND s.mode='dyhub' AND (r.status='submitted' OR (r.status='failed' AND r.failure_reason='text_limited'))",
          [owner, sid],
        )
      ).rows
    : [];
  return classifyEvents(rows.rows, receipts);
}
