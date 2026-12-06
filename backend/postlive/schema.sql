BEGIN;
-- Additive migration. Run after schema.sql, next_plans.sql, forecast_plans.sql, agent.sql.
CREATE UNIQUE INDEX IF NOT EXISTS postlive_session_owner ON sessions(owner,id);
CREATE UNIQUE INDEX IF NOT EXISTS postlive_event_session ON events(session_id,seq);
CREATE TABLE IF NOT EXISTS post_recordings (
 id uuid PRIMARY KEY, owner uuid NOT NULL, session_id uuid NOT NULL,
 created_at timestamptz NOT NULL DEFAULT now(), finalized_at timestamptz,
 state text NOT NULL DEFAULT 'recording' CHECK(state IN ('recording','complete','partial')),
 last_seq integer CHECK(last_seq>=-1), revision integer NOT NULL DEFAULT 0,
 source text NOT NULL CHECK(source IN ('microphone','soundcard','mixed')),
 clock jsonb NOT NULL DEFAULT '{}', manifest jsonb NOT NULL DEFAULT '{}',
 asr_revision text, asr_state text NOT NULL DEFAULT 'pending',
 UNIQUE(owner,session_id,id),
 FOREIGN KEY(owner,session_id) REFERENCES sessions(owner,id)
);
CREATE UNIQUE INDEX IF NOT EXISTS post_one_recorder ON post_recordings(session_id) WHERE state='recording';
CREATE TABLE IF NOT EXISTS post_chunks (
 recording_id uuid NOT NULL REFERENCES post_recordings(id), seq integer NOT NULL CHECK(seq>=0),
 start_ms bigint NOT NULL CHECK(start_ms>=0), samples integer NOT NULL CHECK(samples BETWEEN 1 AND 160000),
 rate integer NOT NULL DEFAULT 16000 CHECK(rate=16000), sha256 text NOT NULL CHECK(sha256 ~ '^[a-f0-9]{64}$'),
 uncertainty_ms integer NOT NULL CHECK(uncertainty_ms BETWEEN 0 AND 60000),
 received_at timestamptz NOT NULL DEFAULT now(), PRIMARY KEY(recording_id,seq)
);
CREATE TABLE IF NOT EXISTS post_segments (
 id uuid PRIMARY KEY, owner uuid NOT NULL, session_id uuid NOT NULL, recording_id uuid NOT NULL,
 asr_revision text NOT NULL, start_ms bigint NOT NULL, end_ms bigint NOT NULL CHECK(end_ms>start_ms),
 text_raw text NOT NULL, text text NOT NULL, words jsonb NOT NULL DEFAULT '[]',
 quality jsonb NOT NULL DEFAULT '{}', revision integer NOT NULL DEFAULT 0,
 FOREIGN KEY(owner,session_id,recording_id) REFERENCES post_recordings(owner,session_id,id),
 UNIQUE(owner,session_id,id)
);
CREATE INDEX IF NOT EXISTS post_segments_time ON post_segments(session_id,start_ms,id);
CREATE TABLE IF NOT EXISTS post_jobs (
 id uuid PRIMARY KEY, owner uuid NOT NULL, session_id uuid NOT NULL,
 request_id uuid NOT NULL, input_hash text NOT NULL, config jsonb NOT NULL, input jsonb NOT NULL,
 state text NOT NULL DEFAULT 'queued', phase text NOT NULL DEFAULT 'queued',
 progress jsonb NOT NULL DEFAULT '{}', result jsonb, error text,
 lease_id uuid, lease_until timestamptz, cancel_requested boolean NOT NULL DEFAULT false,
 created_at timestamptz NOT NULL DEFAULT now(), updated_at timestamptz NOT NULL DEFAULT now(),
 UNIQUE(owner,request_id), UNIQUE(owner,session_id,id),
 FOREIGN KEY(owner,session_id) REFERENCES sessions(owner,id)
);
CREATE INDEX IF NOT EXISTS post_job_queue ON post_jobs(created_at) WHERE state IN ('queued','running');
CREATE TABLE IF NOT EXISTS post_matches (
 id uuid PRIMARY KEY, owner uuid NOT NULL, session_id uuid NOT NULL, job_id uuid NOT NULL,
 event_seq bigint NOT NULL, question_index integer NOT NULL DEFAULT 0,
 question jsonb NOT NULL, answer jsonb NOT NULL, revision integer NOT NULL DEFAULT 0,
 FOREIGN KEY(owner,session_id,job_id) REFERENCES post_jobs(owner,session_id,id),
 FOREIGN KEY(session_id,event_seq) REFERENCES events(session_id,seq),
 UNIQUE(job_id,event_seq,question_index)
);
CREATE INDEX IF NOT EXISTS post_matches_page ON post_matches(job_id,event_seq,question_index);
CREATE TABLE IF NOT EXISTS post_edits (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(), owner uuid NOT NULL, session_id uuid NOT NULL,
 target uuid NOT NULL, kind text NOT NULL CHECK(kind IN ('transcript','match')),
 previous jsonb NOT NULL, updated jsonb NOT NULL,
 created_at timestamptz NOT NULL DEFAULT now(),
 FOREIGN KEY(owner,session_id) REFERENCES sessions(owner,id)
);
GRANT SELECT,INSERT,UPDATE ON post_recordings,post_chunks,post_segments,post_jobs,post_matches,post_edits TO tide_copilot;
COMMIT;
