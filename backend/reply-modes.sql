BEGIN;

-- Existing enabled sessions retain the conservative mode. Reapplying the migration
-- leaves sessions explicitly upgraded to auto alone.
ALTER TABLE sessions ADD COLUMN IF NOT EXISTS auto_reply_mode text
  CHECK (auto_reply_mode IN ('off','smart','auto'));
UPDATE sessions SET auto_reply_mode=CASE WHEN auto_replies THEN 'smart' ELSE 'off' END
  WHERE auto_reply_mode IS NULL;
ALTER TABLE sessions ALTER COLUMN auto_reply_mode SET DEFAULT 'off',
                     ALTER COLUMN auto_reply_mode SET NOT NULL;

ALTER TABLE desktop_replies ADD COLUMN IF NOT EXISTS minimum_mode text NOT NULL DEFAULT 'smart'
  CHECK (minimum_mode IN ('smart','auto')),
  ADD COLUMN IF NOT EXISTS proof_key text;

CREATE OR REPLACE FUNCTION tide_sync_auto_reply_mode() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP='INSERT' THEN
    IF NEW.auto_reply_mode='off' AND NEW.auto_replies THEN NEW.auto_reply_mode:='smart'; END IF;
  ELSIF TG_ARGV[0]='legacy' AND NEW.auto_reply_mode=OLD.auto_reply_mode THEN
    NEW.auto_reply_mode:=CASE WHEN NEW.auto_replies THEN 'smart' ELSE 'off' END;
  END IF;
  NEW.auto_replies:=NEW.auto_reply_mode<>'off';
  IF TG_OP='UPDATE' AND NEW.auto_reply_mode<>OLD.auto_reply_mode AND NEW.auto_reply_mode<>'auto' THEN
    UPDATE desktop_replies SET status='cancelled',failure_reason='auto_mode_changed',updated=clock_timestamp()
      WHERE session_id=NEW.id AND mode='auto' AND status='queued'
        AND (NEW.auto_reply_mode='off' OR minimum_mode='auto');
  END IF;
  RETURN NEW;
END;
$$;
CREATE OR REPLACE TRIGGER tide_sync_auto_reply_mode
  BEFORE INSERT OR UPDATE OF auto_reply_mode ON sessions
  FOR EACH ROW EXECUTE FUNCTION tide_sync_auto_reply_mode('mode');
CREATE OR REPLACE TRIGGER tide_sync_legacy_auto_replies
  BEFORE UPDATE OF auto_replies ON sessions
  FOR EACH ROW EXECUTE FUNCTION tide_sync_auto_reply_mode('legacy');

-- Newly paired public replies only. Historical tasks keep both columns NULL.
ALTER TABLE desktop_replies ADD COLUMN IF NOT EXISTS echo_started_at timestamptz,
  ADD COLUMN IF NOT EXISTS echo_check_at timestamptz;
CREATE INDEX IF NOT EXISTS desktop_reply_echo_due ON desktop_replies(echo_check_at,id) WHERE echo_check_at IS NOT NULL;
CREATE INDEX IF NOT EXISTS desktop_reply_echo_time ON desktop_replies(session_id,updated)
  WHERE status IN ('submitted','inflight','unknown');

COMMIT;
