-- Apply once in the application's database inside an owner transaction.
-- Isolate each host database and never grant it to Server or provider roles.
CREATE SCHEMA outpost_relay;
REVOKE ALL ON SCHEMA outpost_relay FROM PUBLIC;

CREATE TABLE outpost_relay.events (
  namespace text NOT NULL CHECK (namespace ~ '^[a-z][a-z0-9_-]{0,63}$'),
  occurrence uuid NOT NULL,
  fingerprint bytea NOT NULL CHECK (octet_length(fingerprint)=32),
  expires_at timestamptz NOT NULL CHECK (isfinite(expires_at)),
  snapshot jsonb,
  state text NOT NULL DEFAULT 'pending' CHECK (state IN ('pending','leased','accepted','hold')),
  due_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  lease uuid,
  attempts integer NOT NULL DEFAULT 0 CHECK (attempts>=0),
  message_id uuid,
  correlation_id uuid,
  PRIMARY KEY (namespace,occurrence),
  CHECK ((state='leased')=(lease IS NOT NULL)),
  CHECK ((state='accepted')=(message_id IS NOT NULL)),
  CHECK ((state='accepted')=(correlation_id IS NOT NULL)),
  CHECK (state NOT IN ('pending','leased') OR snapshot IS NOT NULL),
  CHECK (state <> 'accepted' OR snapshot IS NULL),
  CHECK (snapshot IS NULL OR
    (snapshot->>'alg') IS NOT DISTINCT FROM 'ml-kem-768-hkdf-sha256-aes-256-gcm')
);
REVOKE ALL ON outpost_relay.events FROM PUBLIC;
CREATE INDEX relay_due ON outpost_relay.events (namespace,due_at,occurrence)
  WHERE state IN ('pending','leased');
CREATE INDEX relay_hold_expiry ON outpost_relay.events (namespace,expires_at)
  WHERE state='hold' AND snapshot IS NOT NULL;
