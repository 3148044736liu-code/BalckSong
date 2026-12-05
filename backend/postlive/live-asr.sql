BEGIN;
ALTER TABLE post_recordings ADD COLUMN IF NOT EXISTS asr_live_next int NOT NULL DEFAULT 0;
ALTER TABLE post_recordings ADD COLUMN IF NOT EXISTS asr_live_state text;
ALTER TABLE post_recordings ADD COLUMN IF NOT EXISTS asr_live_retry timestamptz;
CREATE INDEX IF NOT EXISTS live_speech_match ON post_segments(start_ms) WHERE quality->>'matcher' IN ('queued','working');
COMMIT;
