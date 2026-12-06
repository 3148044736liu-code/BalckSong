BEGIN;

-- Settings belong to the bound merchant and room. Empty names disable the fallback.
CREATE TABLE IF NOT EXISTS participant_settings (
  owner uuid NOT NULL REFERENCES spaces(id),
  room text NOT NULL,
  host_nickname text NOT NULL DEFAULT '' CHECK (length(host_nickname) <= 64),
  assistant_nickname text NOT NULL DEFAULT '' CHECK (length(assistant_nickname) <= 64),
  revision uuid NOT NULL,
  PRIMARY KEY (owner, room),
  CHECK (host_nickname = '' OR host_nickname <> assistant_nickname)
);
GRANT SELECT, INSERT, UPDATE ON participant_settings TO tide_copilot;

CREATE INDEX IF NOT EXISTS participant_confirmed_actor
  ON events (session_id, (payload->>'viewer'))
  WHERE kind='staff_chat' AND source='dyhub' AND payload->>'participantEvidence' IN ('collector','bound_uid');
CREATE INDEX IF NOT EXISTS participant_staff_feed ON events(session_id,seq DESC) WHERE kind='staff_chat';
CREATE INDEX IF NOT EXISTS participant_capture_time
  ON events (session_id, received)
  WHERE kind IN ('chat','staff_chat') AND source='dyhub';

-- A read-only projection for pre-classifier rows. Never learn a staff account from
-- display names or reply bodies. A legacy receipt can identify only its own echo.
CREATE OR REPLACE FUNCTION tide_legacy_staff(target_session uuid)
RETURNS TABLE(event_id text, participant_role text)
LANGUAGE sql STABLE AS $$
  WITH actors AS (
    SELECT payload->>'viewer' AS viewer,
           CASE WHEN count(DISTINCT payload->>'participantRole')=1 THEN min(payload->>'participantRole') END AS role
    FROM events
    WHERE session_id=target_session AND kind='staff_chat' AND source='dyhub'
      AND payload->>'participantEvidence' IN ('collector','bound_uid')
      AND payload->>'participantRole' IN ('host','assistant')
      AND payload->>'viewer' ~ '^[a-f0-9]{64}$'
    GROUP BY payload->>'viewer'
  ), candidates AS (
    SELECT e.seq,e.event_id,e.kind,e.payload,settings.assistant_nickname,
           count(*) OVER (PARTITION BY r.id) AS echoes,
           count(*) OVER (PARTITION BY e.seq) AS receipts
    FROM sessions s JOIN participant_settings settings ON settings.owner=s.owner AND settings.room=s.room
    JOIN desktop_replies r ON r.session_id=s.id AND r.status='submitted'
    JOIN events e ON e.session_id=s.id AND e.source='dyhub' AND e.kind IN ('chat','staff_chat')
      AND e.event_id<>r.event_id AND e.payload->>'content'=r.body
      AND e.received BETWEEN r.updated-interval '3 seconds' AND r.updated+interval '5 seconds'
      AND e.occurred BETWEEN r.updated-interval '3 seconds' AND r.updated+interval '5 seconds'
    WHERE s.id=target_session AND s.mode='dyhub' AND settings.assistant_nickname<>''
  ), evidence AS (
    SELECT e.event_id,e.payload->>'participantRole' AS role,3 AS priority FROM events e
    WHERE e.session_id=target_session AND e.kind='chat' AND e.source='dyhub'
      AND e.payload->>'participantRole' IN ('host','assistant')
    UNION ALL
    SELECT e.event_id,a.role,2 FROM actors a JOIN events e
      ON e.session_id=target_session AND e.payload->>'viewer'=a.viewer
    WHERE e.kind='chat' AND e.source='dyhub' AND coalesce(e.payload->>'participantRole','viewer')='viewer'
      AND NOT coalesce((e.payload->'excludedParticipantRoles') ? a.role,false)
    UNION ALL
    SELECT c.event_id,'assistant',1 FROM candidates c
    WHERE c.echoes=1 AND c.receipts=1 AND c.kind='chat' AND NOT (c.payload ? 'participantRole')
      AND c.payload->>'nickname'=c.assistant_nickname
  )
  SELECT best.event_id,best.role FROM (
    SELECT DISTINCT ON (e.event_id) e.event_id,e.role FROM evidence e ORDER BY e.event_id,e.priority DESC
  ) best WHERE best.role IN ('host','assistant')
$$;

COMMIT;
