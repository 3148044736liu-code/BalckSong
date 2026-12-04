BEGIN;
CREATE TABLE spaces (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
 digest text NOT NULL UNIQUE,
 created_at timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE sessions (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
 owner uuid NOT NULL REFERENCES spaces,
 room text NOT NULL CHECK (room ~ '^[0-9]{1,24}$'),
 title text NOT NULL,
 mode text NOT NULL CHECK(mode IN ('manual','demo','dyhub')),
 started timestamptz NOT NULL DEFAULT now(),
 ended timestamptz,
 stage int NOT NULL DEFAULT 0,
 step int NOT NULL DEFAULT 0,
 request_id uuid NOT NULL,
 UNIQUE(owner,request_id)
);
CREATE UNIQUE INDEX active_session ON sessions(owner) WHERE ended IS NULL;
CREATE INDEX history ON sessions(owner,started DESC);
CREATE TABLE events (
 seq bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
 session_id uuid NOT NULL REFERENCES sessions,
 event_id text NOT NULL,
 source text NOT NULL,
 occurred timestamptz NOT NULL,
 received timestamptz NOT NULL DEFAULT now(),
 kind text NOT NULL,
 payload jsonb NOT NULL,
 answered boolean NOT NULL DEFAULT false,
 UNIQUE(session_id,event_id)
);
CREATE TABLE knowledge (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
 owner uuid NOT NULL REFERENCES spaces,
 category text NOT NULL,
 name text NOT NULL,
 detail text NOT NULL,
 price numeric(10,2),
 valid_until date,
 updated timestamptz NOT NULL DEFAULT now(),
 mime text,
 media bytea,
 deleted boolean NOT NULL DEFAULT false
);
CREATE INDEX knowledge_owner ON knowledge(owner);
CREATE TABLE requests (
 owner uuid NOT NULL REFERENCES spaces,
 id uuid NOT NULL,
 PRIMARY KEY(owner,id)
);
REVOKE ALL ON SCHEMA public FROM PUBLIC;
GRANT USAGE ON SCHEMA public TO tide_copilot;
GRANT SELECT, INSERT ON spaces, requests TO tide_copilot;
GRANT UPDATE (digest) ON spaces TO tide_copilot;
GRANT SELECT, INSERT, UPDATE ON sessions, events, knowledge TO tide_copilot;
GRANT USAGE, SELECT ON ALL SEQUENCES IN SCHEMA public TO tide_copilot;
COMMIT;
