BEGIN;
CREATE TABLE IF NOT EXISTS next_plans (
 owner uuid PRIMARY KEY REFERENCES spaces,
 source uuid NOT NULL REFERENCES sessions,
 draft jsonb NOT NULL,
 revision uuid NOT NULL
);
GRANT SELECT,INSERT,UPDATE ON next_plans TO tide_copilot;
COMMIT;
