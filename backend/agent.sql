BEGIN;
ALTER TABLE spaces ADD COLUMN IF NOT EXISTS common_enabled boolean NOT NULL DEFAULT true,
 ADD COLUMN IF NOT EXISTS merchant_enabled boolean NOT NULL DEFAULT true,
 ADD COLUMN IF NOT EXISTS ai_enabled boolean NOT NULL DEFAULT false;
GRANT UPDATE(common_enabled, merchant_enabled, ai_enabled) ON spaces TO tide_copilot;
ALTER TABLE knowledge ADD COLUMN IF NOT EXISTS spec jsonb;
CREATE UNIQUE INDEX IF NOT EXISTS unique_active_link ON knowledge(owner,(spec->>'link'))
 WHERE NOT deleted AND spec ? 'link';
CREATE INDEX IF NOT EXISTS agent_jobs ON events(seq)
 WHERE payload->>'state' IN ('queued','running');
CREATE INDEX IF NOT EXISTS agent_timeline ON events(session_id,seq DESC);
CREATE INDEX IF NOT EXISTS agent_viewer_history ON events(session_id,(payload->>'viewer'),seq DESC)
 WHERE kind='chat';
COMMIT;
