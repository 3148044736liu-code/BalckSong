BEGIN;
CREATE TABLE IF NOT EXISTS workspace_devices (
 digest text PRIMARY KEY, owner uuid NOT NULL REFERENCES spaces
);
CREATE TABLE IF NOT EXISTS workspace_invites (
 owner uuid PRIMARY KEY REFERENCES spaces, digest text NOT NULL UNIQUE, expires timestamptz NOT NULL
);
ALTER TABLE sessions ADD COLUMN IF NOT EXISTS auto_replies boolean NOT NULL DEFAULT false;
CREATE TABLE IF NOT EXISTS desktop_replies (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(), session_id uuid NOT NULL, event_id text NOT NULL,
 body text NOT NULL, mode text NOT NULL CHECK(mode IN ('manual','auto')), evidence uuid REFERENCES knowledge,
 status text NOT NULL DEFAULT 'queued' CHECK(status IN ('queued','inflight','submitted','unknown','failed','expired','cancelled')),
 created timestamptz NOT NULL DEFAULT clock_timestamp(), updated timestamptz NOT NULL DEFAULT clock_timestamp(),
 UNIQUE(session_id,event_id), FOREIGN KEY(session_id,event_id) REFERENCES events(session_id,event_id)
);
ALTER TABLE desktop_replies ADD COLUMN IF NOT EXISTS attempt_id uuid,
 ADD COLUMN IF NOT EXISTS failure_reason text;
CREATE INDEX IF NOT EXISTS desktop_replies_pending ON desktop_replies(session_id,status,created);
GRANT SELECT,INSERT ON workspace_devices TO tide_copilot;
GRANT SELECT,INSERT,DELETE,UPDATE ON workspace_invites TO tide_copilot;
GRANT SELECT,INSERT,UPDATE ON desktop_replies TO tide_copilot;
COMMIT;
