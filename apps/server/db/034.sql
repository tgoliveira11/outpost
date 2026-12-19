-- One transaction after 030. No logins or default capabilities.
DO $target$
BEGIN
  IF current_database()<>'outpost_server' OR current_user<>'neondb_owner'
     OR to_regprocedure('op.sync_signal()') IS NULL THEN
    RAISE EXCEPTION 'Unexpected approval target';
  END IF;
END
$target$;
--> statement-breakpoint
SET LOCAL ROLE op_owner;
--> statement-breakpoint
CREATE TABLE op.reviews (
  namespace_id text REFERENCES op.namespaces,
  request_id uuid NOT NULL DEFAULT gen_random_uuid(),
  occurrence text NOT NULL,
  actor text NOT NULL,
  key_id text NOT NULL,
  revision text NOT NULL,
  operation text NOT NULL CHECK(operation IN ('send','replay')),
  command_key text NOT NULL,
  correlation uuid NOT NULL,
  message_id text NOT NULL,
  fingerprint text NOT NULL,
  key_version text NOT NULL,
  binding text NOT NULL,
  data jsonb,
  envelope jsonb,
  deadline timestamptz NOT NULL,
  decision text NOT NULL DEFAULT 'pending' CHECK(decision IN ('pending','approved','denied','expired')),
  PRIMARY KEY(namespace_id,occurrence),
  UNIQUE(namespace_id,request_id),
  UNIQUE(namespace_id,command_key),
  CHECK ((decision='pending' AND data IS NOT NULL AND envelope IS NOT NULL AND op.is_pq_envelope(envelope))
     OR (decision<>'pending' AND data IS NULL AND envelope IS NULL))
);
--> statement-breakpoint
CREATE INDEX review_expiry ON op.reviews(namespace_id,deadline) WHERE decision='pending';
--> statement-breakpoint
ALTER TABLE op.reviews ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE op.reviews FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE POLICY scoped ON op.reviews USING(namespace_id=op.scope() AND actor=current_setting('op.actor',true));
--> statement-breakpoint
GRANT SELECT,INSERT,UPDATE(decision,data,envelope) ON op.reviews TO op_api;
--> statement-breakpoint
CREATE TABLE op.agent_budgets (
  namespace_id text REFERENCES op.namespaces, dimension text NOT NULL,
  bucket timestamptz NOT NULL, used integer NOT NULL,
  PRIMARY KEY(namespace_id,dimension)
);
--> statement-breakpoint
ALTER TABLE op.agent_budgets ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE op.agent_budgets FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE POLICY scoped ON op.agent_budgets USING(namespace_id=op.scope());
--> statement-breakpoint
GRANT SELECT,INSERT,UPDATE ON op.agent_budgets TO op_api;
--> statement-breakpoint
RESET ROLE;
