import type { PoolClient } from "pg";
import { safeAvatarUrl } from "./studio/display-user.mjs";

export type StaffRole = "host" | "assistant";
export type ParticipantRole = StaffRole | "viewer" | "unknown";
type SessionScope = { id: string; owner: string; room: string };
type Author = {
  nickname: string;
  displayNickname?: string;
  viewer?: string;
  isAnchor?: boolean;
  isSender?: boolean;
  boundRole?: boolean;
  hostIdConfigured?: boolean;
  assistantIdConfigured?: boolean;
};

export const audienceChat = "kind='chat' AND event_id NOT IN (SELECT event_id FROM tide_legacy_staff($1))";

export async function participantSettings(c: PoolClient, owner: string, room: string) {
  const { rows } = await c.query(
    'SELECT host_nickname AS "hostNickname",assistant_nickname AS "assistantNickname",revision FROM participant_settings WHERE owner=$1 AND room=$2',
    [owner, room],
  );
  return rows[0] ?? { hostNickname: "", assistantNickname: "", revision: null };
}

export async function saveParticipantSettings(c: PoolClient, owner: string, room: string,
  host: string, assistant: string, revision: string | null, request: string) {
  const saved = await c.query(
    `INSERT INTO participant_settings(owner,room,host_nickname,assistant_nickname,revision)
     VALUES ($1,$2,$3,$4,$6)
     ON CONFLICT (owner,room) DO UPDATE SET host_nickname=excluded.host_nickname,
       assistant_nickname=excluded.assistant_nickname, revision=excluded.revision
     WHERE (participant_settings.revision=$5 AND $5 IS DISTINCT FROM $6)
        OR (participant_settings.revision=$6 AND participant_settings.host_nickname=excluded.host_nickname
            AND participant_settings.assistant_nickname=excluded.assistant_nickname)`,
    [owner, room, host, assistant, revision, request],
  );
  return saved.rowCount === 1;
}

export async function liveStaff(c: PoolClient, s: SessionScope, author: Author):
  Promise<{ participantRole: StaffRole; participantEvidence: string } | undefined> {
  const direct = author.isAnchor === true ? "host" : author.isSender === true ? "assistant" : undefined;
  if (direct) return { participantRole: direct, participantEvidence: author.boundRole ? "bound_uid" : "collector" };
  if (author.isAnchor === false && author.isSender === false) return;
  const { rows: [row] } = await c.query(
    `SELECT settings.host_nickname,settings.assistant_nickname,
       actors.matching,actors.pinned
     FROM (SELECT
       coalesce(array_agg(DISTINCT payload->>'participantRole') FILTER (WHERE payload->>'viewer'=$4),'{}') AS matching,
       coalesce(array_agg(DISTINCT payload->>'participantRole'),'{}') AS pinned
       FROM events WHERE session_id=$1 AND kind='staff_chat' AND source='dyhub'
         AND payload->>'participantEvidence' IN ('collector','bound_uid')
         AND payload->>'viewer' IS NOT NULL
     ) actors LEFT JOIN participant_settings settings ON settings.owner=$2 AND settings.room=$3`,
    [s.id, s.owner, s.room, author.viewer ?? null],
  );
  if (row.matching.length > 1) return;
  if (row.matching.length === 1) {
    const role = row.matching[0];
    if ((role === "host" && author.isAnchor !== false) || (role === "assistant" && author.isSender !== false))
      return { participantRole: role, participantEvidence: "session_actor" };
    return;
  }
  const name = author.displayNickname;
  if (name && author.isAnchor !== false && !author.hostIdConfigured && !row.pinned.includes("host") && name === row.host_nickname)
    return { participantRole: "host", participantEvidence: "configured_nickname" };
  if (name && author.isSender !== false && !author.assistantIdConfigured && !row.pinned.includes("assistant") && name === row.assistant_nickname)
    return { participantRole: "assistant", participantEvidence: "configured_nickname" };
}

export function participantRole(event: { kind: string; payload?: { participantRole?: unknown } }): ParticipantRole {
  if (event.kind === "speech") return "host";
  const role = event.payload?.participantRole;
  if ((event.kind === "staff_chat" || event.kind === "chat") && (role === "host" || role === "assistant")) return role;
  return event.kind === "chat" && role === "viewer" ? "viewer" : "unknown";
}

// Only display fields leave the workspace. Old AI/customer attributes cannot leak into the staff feed.
export function displayStaffRow(row: Record<string, any>, role: StaffRole) {
  const { nickname, content, timing } = row.payload;
  const avatarUrl = safeAvatarUrl(row.payload.avatarUrl);
  return { ...row, kind: "staff_chat", answered: false, delivery: null, delivery_mode: null, delivery_reason: null,
    payload: { nickname, content, timing, participantRole: role, ...(avatarUrl ? { avatarUrl } : {}) } };
}

// null means the session does not belong to the authenticated workspace.
export async function participantRoles(c: PoolClient, owner: string, session: string, ids: string[]) {
  const scope = await c.query("SELECT 1 FROM sessions WHERE owner=$1 AND id=$2", [owner, session]);
  if (!scope.rowCount) return null;
  const { rows } = await c.query(
    `SELECT e.event_id,e.kind,coalesce(l.participant_role,e.payload->>'participantRole') AS role
     FROM events e LEFT JOIN tide_legacy_staff($1) l ON l.event_id=e.event_id
     WHERE e.session_id=$1 AND e.event_id=ANY($2::text[])`, [session, ids],
  );
  return Object.fromEntries(rows.map(e => [e.event_id, participantRole({ kind: e.kind, payload: { participantRole: e.role } })]));
}
