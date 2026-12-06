BEGIN;

-- Live capture has to survive reconnects. Admit a session to review only when
-- its final server timestamps meet the duration policy.
CREATE TABLE IF NOT EXISTS review_archives (
  session_id uuid PRIMARY KEY REFERENCES sessions(id) ON DELETE CASCADE
);

CREATE OR REPLACE FUNCTION tide_review_eligible(started timestamptz, ended timestamptz)
RETURNS boolean LANGUAGE sql IMMUTABLE STRICT
AS $$ SELECT ended - started >= interval '5 minutes' $$;

CREATE OR REPLACE FUNCTION tide_sync_review_archive()
RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF tide_review_eligible(NEW.started, NEW.ended) THEN
    INSERT INTO review_archives(session_id) VALUES (NEW.id) ON CONFLICT DO NOTHING;
  ELSIF TG_OP = 'UPDATE' THEN
    DELETE FROM review_archives WHERE session_id = NEW.id;
  END IF;
  RETURN NEW;
END
$$;

DROP TRIGGER IF EXISTS sync_review_archive ON sessions;
CREATE TRIGGER sync_review_archive AFTER INSERT OR UPDATE OF started, ended ON sessions
FOR EACH ROW EXECUTE FUNCTION tide_sync_review_archive();

INSERT INTO review_archives(session_id)
SELECT id FROM sessions WHERE tide_review_eligible(started, ended) ON CONFLICT DO NOTHING;
GRANT SELECT, INSERT, DELETE ON review_archives TO tide_copilot;
COMMIT;
