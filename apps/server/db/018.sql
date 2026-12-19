-- Run all statements once in one owner transaction after 014.
-- No key material, data rewrites or grants on the inbox.
DO $target$
BEGIN
  IF current_database() <> 'outpost_server' OR current_user <> 'neondb_owner' THEN
    RAISE EXCEPTION 'Unexpected envelope migration target';
  END IF;
END
$target$;
--> statement-breakpoint
SET LOCAL ROLE op_owner;
--> statement-breakpoint
LOCK TABLE op.messages, op.inbox IN ACCESS EXCLUSIVE MODE;
--> statement-breakpoint
-- Forced RLS must not conceal an existing message during the install check.
-- Require the unrestricted SELECT policy installed for op_owner by 001.
DO $empty$
BEGIN
  IF NOT EXISTS (
    SELECT FROM pg_catalog.pg_policy
    WHERE polrelid = 'op.messages'::regclass AND polname = 'schedule'
      AND polcmd = 'r' AND polpermissive AND 'op_owner'::regrole::oid = ANY(polroles)
      AND pg_catalog.pg_get_expr(polqual,polrelid) = 'true'
  ) OR EXISTS (
    SELECT FROM pg_catalog.pg_policy
    WHERE polrelid = 'op.messages'::regclass AND NOT polpermissive
  ) THEN
    RAISE EXCEPTION 'Cannot verify full message visibility';
  END IF;
  IF EXISTS (SELECT FROM op.messages) THEN
    RAISE EXCEPTION 'Envelope migration requires an empty Server message ledger';
  END IF;
END
$empty$;
--> statement-breakpoint
-- Structural guard for the published Outpost 2.1.1 MlKem768SealEncryptor.
-- Only the authorized opener can authenticate the message and column binding.
CREATE FUNCTION op.is_pq_envelope(doc jsonb)
RETURNS boolean LANGUAGE plpgsql IMMUTABLE STRICT SET search_path = pg_catalog AS $validate$
DECLARE
  fields CONSTANT text[] := ARRAY['alg','pqVersion','bound','keyId','iv','tag','kemCiphertext','ciphertext'];
  field_name text;
  encoded text;
  raw bytea;
BEGIN
  IF jsonb_typeof(doc) <> 'object' THEN RETURN false; END IF;
  IF NOT (doc ?& fields) OR doc - fields <> '{}'::jsonb
     OR doc->'alg' <> '"ml-kem-768-hkdf-sha256-aes-256-gcm"'::jsonb
     OR doc->'pqVersion' <> '1'::jsonb OR doc->'bound' <> 'true'::jsonb
     OR jsonb_typeof(doc->'keyId') <> 'string'
     OR (doc->>'keyId') COLLATE "C" !~ '^[A-Za-z0-9][A-Za-z0-9_.:-]{0,127}$' THEN
    RETURN false;
  END IF;
  FOREACH field_name IN ARRAY ARRAY['iv','tag','kemCiphertext','ciphertext'] LOOP
    IF jsonb_typeof(doc->field_name) <> 'string' THEN RETURN false; END IF;
    encoded := doc->>field_name;
    raw := decode(encoded, 'base64');
    -- PostgreSQL's encoder wraps output at 76 columns. Node emits a single line.
    IF replace(encode(raw, 'base64'), chr(10), '') <> encoded OR octet_length(raw) = 0
       OR (field_name = 'iv' AND octet_length(raw) <> 12)
       OR (field_name = 'tag' AND octet_length(raw) <> 16)
       OR (field_name = 'kemCiphertext' AND octet_length(raw) <> 1088) THEN
      RETURN false;
    END IF;
  END LOOP;
  RETURN true;
EXCEPTION WHEN data_exception THEN
  RETURN false;
END
$validate$;
--> statement-breakpoint
REVOKE ALL ON FUNCTION op.is_pq_envelope(jsonb) FROM PUBLIC;
--> statement-breakpoint
GRANT EXECUTE ON FUNCTION op.is_pq_envelope(jsonb) TO op_api, op_worker, op_callback, op_retention;
--> statement-breakpoint
-- A CHECK alone cannot distinguish an unsealed insert from retention.
-- Keep the trigger invoker-scoped so current_user is the transaction-local role.
CREATE FUNCTION op.guard_snapshot_redaction()
RETURNS trigger LANGUAGE plpgsql SECURITY INVOKER SET search_path = pg_catalog AS $redact$
DECLARE
  marker CONSTANT jsonb := '{"redacted":true}'::jsonb;
BEGIN
  IF TG_OP = 'INSERT' THEN
    IF NEW.snapshot = marker THEN
      RAISE EXCEPTION 'Cannot insert a redacted snapshot' USING ERRCODE = '23514';
    END IF;
  ELSIF NEW.snapshot IS DISTINCT FROM OLD.snapshot THEN
    IF current_user <> 'op_retention' OR NEW.snapshot IS DISTINCT FROM marker OR
       NOT (OLD.expires_at <= clock_timestamp() OR
            OLD.state IN ('delivered','bounced','complained','failed','suppressed','expired')) THEN
      RAISE EXCEPTION 'Snapshot change denied' USING ERRCODE = '23514';
    END IF;
  END IF;
  RETURN NEW;
END
$redact$;
--> statement-breakpoint
REVOKE ALL ON FUNCTION op.guard_snapshot_redaction() FROM PUBLIC;
--> statement-breakpoint
CREATE TRIGGER guard_snapshot_redaction AFTER INSERT OR UPDATE ON op.messages
FOR EACH ROW EXECUTE FUNCTION op.guard_snapshot_redaction();
--> statement-breakpoint
ALTER TABLE op.messages ADD CONSTRAINT messages_pq_snapshot
CHECK (snapshot = '{"redacted":true}'::jsonb OR op.is_pq_envelope(snapshot) IS TRUE);
--> statement-breakpoint
ALTER TABLE op.inbox ADD CONSTRAINT inbox_pq_body
CHECK (op.is_pq_envelope(body) IS TRUE);
--> statement-breakpoint
RESET ROLE;
