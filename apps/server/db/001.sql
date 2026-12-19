-- Server G1 only. Run as bootstrap superuser in a dedicated disposable cluster.
-- Roles are cluster-wide. Never adopt an existing role on first install.
BEGIN;
SET LOCAL search_path = pg_catalog;
DO $bootstrap$
DECLARE
  fresh boolean := to_regnamespace('op') IS NULL;
  r text;
BEGIN
  IF NOT fresh AND NOT EXISTS (
    SELECT FROM pg_namespace n JOIN pg_roles p ON p.oid = n.nspowner
    WHERE n.nspname = 'op' AND p.rolname = 'op_owner'
      AND obj_description(n.oid, 'pg_namespace') = 'Outpost Server 001'
  ) THEN
    RAISE EXCEPTION 'Unexpected schema op';
  END IF;
  FOREACH r IN ARRAY ARRAY['op_owner','op_api','op_worker','op_mapper','op_callback',
                            'op_retention','op_scheduler','op_admin'] LOOP
    IF fresh THEN
      EXECUTE format('CREATE ROLE %I NOLOGIN NOINHERIT NOBYPASSRLS', r);
    ELSIF NOT EXISTS (
      SELECT FROM pg_roles p WHERE p.rolname = r AND NOT
        (rolsuper OR rolbypassrls OR rolcreaterole OR rolcreatedb OR rolreplication
         OR rolcanlogin OR rolinherit OR EXISTS (SELECT FROM pg_auth_members WHERE member = p.oid))
    ) THEN
      RAISE EXCEPTION 'Missing or unsafe role %', r;
    END IF;
  END LOOP;
  IF fresh THEN
    CREATE SCHEMA op AUTHORIZATION op_owner;
    COMMENT ON SCHEMA op IS 'Outpost Server 001';
  END IF;
END
$bootstrap$;

SET LOCAL ROLE op_owner;
REVOKE ALL ON SCHEMA op FROM PUBLIC;
GRANT USAGE ON SCHEMA op TO op_api, op_worker, op_mapper, op_callback,
  op_retention, op_scheduler, op_admin;

CREATE TABLE IF NOT EXISTS op.namespaces (
  namespace_id text PRIMARY KEY CHECK (btrim(namespace_id) <> ''),
  tenant_id text NOT NULL,
  application_id text NOT NULL,
  environment text NOT NULL,
  UNIQUE (tenant_id, application_id, environment),
  UNIQUE (namespace_id, environment)
);

CREATE TABLE IF NOT EXISTS op.accounts (
  provider text NOT NULL,
  account text NOT NULL,
  environment text NOT NULL,
  PRIMARY KEY (provider, account),
  UNIQUE (provider, account, environment)
);

CREATE TABLE IF NOT EXISTS op.bindings (
  namespace_id text NOT NULL,
  provider text NOT NULL,
  account text NOT NULL,
  environment text NOT NULL,
  PRIMARY KEY (namespace_id, provider, account),
  FOREIGN KEY (namespace_id, environment) REFERENCES op.namespaces(namespace_id, environment),
  FOREIGN KEY (provider, account, environment) REFERENCES op.accounts(provider, account, environment)
);

CREATE TABLE IF NOT EXISTS op.messages (
  namespace_id text NOT NULL,
  id text NOT NULL,
  provider text NOT NULL,
  account text NOT NULL,
  purpose text NOT NULL,
  snapshot jsonb NOT NULL,
  recipient_mac text NOT NULL,
  account_mac text NOT NULL,
  policy_revision text NOT NULL,
  sender text NOT NULL,
  lane text NOT NULL,
  state text NOT NULL CHECK (state IN
    ('queued','sending','sent','delivered','bounced','complained','failed','suppressed','expired')),
  due_at timestamptz NOT NULL DEFAULT now(),
  expires_at timestamptz NOT NULL,
  generation integer NOT NULL DEFAULT 1 CHECK (generation > 0),
  fence bigint NOT NULL DEFAULT 0 CHECK (fence >= 0),
  lease_until timestamptz,
  correlation text NOT NULL,
  template_digest text,
  PRIMARY KEY (namespace_id, id),
  UNIQUE (namespace_id, id, provider, account),
  FOREIGN KEY (namespace_id, provider, account) REFERENCES op.bindings
);
CREATE INDEX IF NOT EXISTS messages_due ON op.messages(namespace_id, lane, due_at, id)
  WHERE state = 'queued';
CREATE INDEX IF NOT EXISTS messages_leases ON op.messages(namespace_id, lease_until, id)
  WHERE state = 'sending';

CREATE TABLE IF NOT EXISTS op.commands (
  namespace_id text NOT NULL,
  idempotency_key text NOT NULL CHECK (idempotency_key <> ''),
  operation text NOT NULL,
  request_mac text NOT NULL,
  key_version text NOT NULL,
  target_id text,
  message_id text NOT NULL,
  correlation text NOT NULL,
  expires_at timestamptz NOT NULL,
  PRIMARY KEY (namespace_id, idempotency_key),
  FOREIGN KEY (namespace_id, target_id) REFERENCES op.messages DEFERRABLE INITIALLY DEFERRED,
  FOREIGN KEY (namespace_id, message_id) REFERENCES op.messages DEFERRABLE INITIALLY DEFERRED
);

CREATE TABLE IF NOT EXISTS op.audit (
  namespace_id text REFERENCES op.namespaces,
  id text NOT NULL,
  actor text NOT NULL,
  reason text NOT NULL,
  correlation text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  PRIMARY KEY (namespace_id, id)
);

CREATE TABLE IF NOT EXISTS op.quota (
  namespace_id text REFERENCES op.namespaces,
  bucket text NOT NULL,
  tokens bigint NOT NULL CHECK (tokens >= 0),
  updated_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  PRIMARY KEY (namespace_id, bucket)
);

CREATE TABLE IF NOT EXISTS op.suppressions (
  namespace_id text REFERENCES op.namespaces,
  purpose text NOT NULL,
  recipient_mac text NOT NULL,
  reason text NOT NULL,
  PRIMARY KEY (namespace_id, purpose, recipient_mac)
);

CREATE TABLE IF NOT EXISTS op.receipts (
  namespace_id text NOT NULL,
  provider text NOT NULL,
  account text NOT NULL,
  receipt_id text NOT NULL,
  message_id text NOT NULL,
  generation integer NOT NULL DEFAULT 1 CHECK (generation > 0),
  PRIMARY KEY (provider, account, receipt_id),
  UNIQUE (provider, account, receipt_id, namespace_id, message_id),
  FOREIGN KEY (namespace_id, message_id, provider, account)
    REFERENCES op.messages(namespace_id, id, provider, account)
);

-- Only verified identifiers and disposition. No payload or recipient data.
CREATE TABLE IF NOT EXISTS op.events (
  provider text NOT NULL,
  account text NOT NULL,
  event_id text NOT NULL,
  receipt_id text NOT NULL,
  kind text NOT NULL CHECK (kind IN ('delivered','failed','bounced','complained','hard_bounce')),
  disposition text NOT NULL CHECK (disposition IN ('pending','applied','blocked','stale')),
  conflicted boolean NOT NULL DEFAULT false,
  namespace_id text,
  message_id text,
  PRIMARY KEY (provider, account, event_id),
  CHECK ((namespace_id IS NULL) = (message_id IS NULL)),
  FOREIGN KEY (provider, account) REFERENCES op.accounts,
  FOREIGN KEY (provider, account, receipt_id, namespace_id, message_id)
    REFERENCES op.receipts(provider, account, receipt_id, namespace_id, message_id)
);

CREATE TABLE IF NOT EXISTS op.account_blocks (
  provider text NOT NULL,
  account text NOT NULL,
  account_mac text NOT NULL,
  reason text NOT NULL CHECK (reason IN ('bounce','complaint','bounced','complained','hard_bounce')),
  PRIMARY KEY (provider, account, account_mac),
  FOREIGN KEY (provider, account) REFERENCES op.accounts
);

CREATE TABLE IF NOT EXISTS op.actions (
  namespace_id text REFERENCES op.namespaces,
  id text NOT NULL,
  actor text NOT NULL,
  intent_digest text NOT NULL,
  occurrence text NOT NULL,
  decision text NOT NULL,
  expires_at timestamptz NOT NULL,
  PRIMARY KEY (namespace_id, id),
  UNIQUE (namespace_id, actor, occurrence, intent_digest)
);

CREATE TABLE IF NOT EXISTS op.inbox (
  namespace_id text NOT NULL,
  id text NOT NULL,
  recipient text NOT NULL,
  action_id text NOT NULL,
  body jsonb NOT NULL,
  expires_at timestamptz NOT NULL,
  PRIMARY KEY (namespace_id, id),
  UNIQUE (namespace_id, action_id),
  FOREIGN KEY (namespace_id, action_id) REFERENCES op.actions
);

CREATE TABLE IF NOT EXISTS op.templates (
  namespace_id text REFERENCES op.namespaces,
  id text NOT NULL,
  version text NOT NULL,
  locale text NOT NULL,
  digest text NOT NULL,
  PRIMARY KEY (namespace_id, id, version, locale)
);

CREATE TABLE IF NOT EXISTS op.signals (
  namespace_id text NOT NULL,
  message_id text NOT NULL,
  generation integer NOT NULL,
  due_at timestamptz NOT NULL,
  claimed_at timestamptz,
  published_at timestamptz,
  PRIMARY KEY (namespace_id, message_id, generation),
  FOREIGN KEY (namespace_id, message_id) REFERENCES op.messages
);

CREATE TABLE IF NOT EXISTS op.attempts (
  namespace_id text NOT NULL,
  message_id text NOT NULL,
  generation integer NOT NULL,
  attempt integer NOT NULL,
  PRIMARY KEY (namespace_id, message_id, generation, attempt),
  FOREIGN KEY (namespace_id, message_id) REFERENCES op.messages
);

CREATE TABLE IF NOT EXISTS op.policies (
  namespace_id text REFERENCES op.namespaces,
  revision text NOT NULL,
  grants jsonb NOT NULL,
  PRIMARY KEY (namespace_id, revision)
);

-- Trusted code sets transaction-local context after authorization. A reset
-- custom setting may return an empty string on a previously used connection.
CREATE OR REPLACE FUNCTION op.scope() RETURNS text
LANGUAGE sql STABLE AS $$ SELECT nullif(current_setting('op.namespace_id', true), '') $$;

DO $rls$
DECLARE
  rel text;
  predicate text;
BEGIN
  FOREACH rel IN ARRAY ARRAY['namespaces','bindings','messages','commands','audit',
    'quota','suppressions','receipts','actions','inbox','templates','signals',
    'attempts','policies','accounts','account_blocks','events'] LOOP
    EXECUTE format('ALTER TABLE op.%I ENABLE ROW LEVEL SECURITY', rel);
    EXECUTE format('ALTER TABLE op.%I FORCE ROW LEVEL SECURITY', rel);
    EXECUTE format('DROP POLICY IF EXISTS scoped ON op.%I', rel);
    IF rel IN ('accounts','account_blocks','events') THEN
      CONTINUE;
    END IF;
    predicate := 'namespace_id = op.scope()';
    IF rel = 'actions' THEN
      predicate := predicate || $actor$ AND actor = nullif(current_setting('op.actor', true), '') $actor$;
    ELSIF rel = 'inbox' THEN
      predicate := predicate || $recipient$ AND recipient = nullif(current_setting('op.recipient', true), '') $recipient$;
    END IF;
    EXECUTE format('CREATE POLICY scoped ON op.%I USING (%s) WITH CHECK (%s)',
                   rel, predicate, predicate);
  END LOOP;
END
$rls$;

-- op_owner can cross namespaces only through the following narrow functions
-- when called by a runtime role. No runtime role is a member of op_owner.
DROP POLICY IF EXISTS lookup ON op.receipts;
CREATE POLICY lookup ON op.receipts FOR SELECT TO op_owner USING (true);
-- FOR SHARE also checks UPDATE visibility. This policy adds no write permission.
DROP POLICY IF EXISTS receipt_lock ON op.receipts;
CREATE POLICY receipt_lock ON op.receipts FOR UPDATE TO op_owner USING (true) WITH CHECK (false);
DROP POLICY IF EXISTS schedule ON op.messages;
CREATE POLICY schedule ON op.messages FOR SELECT TO op_owner USING (true);
DROP POLICY IF EXISTS denylist ON op.account_blocks;
CREATE POLICY denylist ON op.account_blocks TO op_owner USING (true) WITH CHECK (true);
DROP POLICY IF EXISTS verified ON op.events;
CREATE POLICY verified ON op.events TO op_mapper USING (true) WITH CHECK (true);

CREATE OR REPLACE FUNCTION op.resolve_receipt(p text, a text, r text)
RETURNS TABLE(namespace_id text, message_id text, generation integer)
LANGUAGE sql SECURITY DEFINER SET search_path = pg_catalog AS $$
  SELECT t.namespace_id, t.message_id, t.generation FROM op.receipts t
  WHERE t.provider = p AND t.account = a AND t.receipt_id = r FOR SHARE OF t
$$;

CREATE OR REPLACE FUNCTION op.due() RETURNS TABLE(namespace_id text, id text)
LANGUAGE sql SECURITY DEFINER SET search_path = pg_catalog AS $$
  SELECT m.namespace_id, m.id FROM op.messages m
  WHERE (m.state = 'queued' AND m.due_at <= now())
     OR (m.state = 'sending' AND m.lease_until <= now())
$$;

CREATE OR REPLACE FUNCTION op.blocked(p text, a text, mac text)
RETURNS boolean LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog AS $$
BEGIN
  IF nullif(mac, '') IS NULL OR NOT EXISTS (
    SELECT FROM op.bindings WHERE namespace_id = op.scope() AND provider = p AND account = a
  ) THEN
    RAISE EXCEPTION 'Missing account binding or MAC';
  END IF;
  RETURN EXISTS (
    SELECT FROM op.account_blocks WHERE provider = p AND account = a AND account_mac = mac
  );
END
$$;

CREATE OR REPLACE FUNCTION op.block_account(p text, a text, r text, why text)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog AS $$
DECLARE
  mac text;
BEGIN
  SELECT m.account_mac INTO STRICT mac FROM op.receipts t
    JOIN op.messages m ON m.namespace_id = t.namespace_id AND m.id = t.message_id
    WHERE t.namespace_id = op.scope() AND t.provider = p AND t.account = a AND t.receipt_id = r;
  INSERT INTO op.account_blocks(provider, account, account_mac, reason)
    VALUES (p, a, mac, why) ON CONFLICT DO NOTHING;
END
$$;

REVOKE EXECUTE ON ALL FUNCTIONS IN SCHEMA op FROM PUBLIC;
GRANT EXECUTE ON FUNCTION op.scope() TO op_api, op_worker, op_retention, op_admin, op_callback;
GRANT EXECUTE ON FUNCTION op.due() TO op_scheduler;
GRANT EXECUTE ON FUNCTION op.resolve_receipt(text,text,text) TO op_mapper;
GRANT EXECUTE ON FUNCTION op.blocked(text,text,text) TO op_api, op_worker;
GRANT EXECUTE ON FUNCTION op.block_account(text,text,text,text) TO op_callback;

GRANT SELECT ON op.namespaces, op.bindings, op.policies TO op_api, op_worker, op_admin;
GRANT SELECT, INSERT ON op.commands, op.messages TO op_api;
GRANT UPDATE (state,generation) ON op.messages TO op_api;
GRANT SELECT, UPDATE (tokens,updated_at) ON op.quota TO op_api;
GRANT SELECT ON op.suppressions TO op_api, op_worker, op_admin;
GRANT SELECT ON op.actions, op.inbox, op.templates TO op_api;
GRANT INSERT ON op.audit TO op_api, op_worker, op_callback, op_admin, op_retention;
GRANT SELECT ON op.audit, op.quota, op.templates TO op_admin;
GRANT SELECT (namespace_id,id,state,correlation,lane,due_at,expires_at) ON op.messages TO op_admin;
GRANT SELECT, UPDATE (state,generation,fence,due_at,lease_until) ON op.messages TO op_worker;
GRANT SELECT, INSERT ON op.receipts, op.attempts TO op_worker;
GRANT INSERT ON op.signals TO op_api;
GRANT SELECT, UPDATE (claimed_at,published_at) ON op.signals TO op_worker;
GRANT SELECT, INSERT, UPDATE (disposition,namespace_id,message_id,conflicted) ON op.events TO op_mapper;
GRANT SELECT (namespace_id,id,generation,recipient_mac,correlation,state,purpose),
  UPDATE (state) ON op.messages TO op_callback;
GRANT INSERT ON op.suppressions TO op_callback;
GRANT SELECT (namespace_id,id,state,expires_at), UPDATE (snapshot) ON op.messages TO op_retention;
COMMIT;
