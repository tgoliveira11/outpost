-- Apply once in one transaction after 013 and 016 as the database owner.
-- The trusted portal must validate the signed ownerFactor and allowlist first.
-- Session settings select the authenticated row. They are not proof of TOTP.
DO $target$
BEGIN
  IF current_database() <> 'outpost_server' OR current_user <> 'neondb_owner'
     OR has_any_column_privilege('outpost_control', 'public.api_keys', 'SELECT,INSERT,UPDATE')
     OR has_table_privilege('outpost_control', 'public.api_keys', 'DELETE,TRUNCATE')
     OR has_schema_privilege('outpost_control', 'op', 'USAGE') THEN
    RAISE EXCEPTION 'Unexpected revocation migration target or grants';
  END IF;
END
$target$;
--> statement-breakpoint
CREATE SCHEMA outpost_control_plane;
--> statement-breakpoint
REVOKE ALL ON SCHEMA outpost_control_plane FROM PUBLIC;
--> statement-breakpoint
-- Enrollment is an operator action. The portal cannot enroll, issue or retarget a key.
CREATE TABLE outpost_control_plane.enrolled_keys (
  key_id uuid PRIMARY KEY REFERENCES public.api_keys(id),
  owner_id uuid NOT NULL REFERENCES public.users(id),
  enrolled_at timestamptz NOT NULL DEFAULT clock_timestamp() CHECK (isfinite(enrolled_at)),
  UNIQUE (key_id, owner_id)
);
--> statement-breakpoint
CREATE TABLE outpost_control_plane.revocation_audit (
  key_id uuid PRIMARY KEY,
  owner_id uuid NOT NULL,
  session_id uuid NOT NULL,
  revoked_at timestamptz NOT NULL,
  reason text NOT NULL CHECK (reason = 'G2 validation'),
  FOREIGN KEY (key_id, owner_id) REFERENCES outpost_control_plane.enrolled_keys(key_id, owner_id)
);
--> statement-breakpoint
REVOKE ALL ON outpost_control_plane.enrolled_keys, outpost_control_plane.revocation_audit
FROM PUBLIC, outpost_control;
--> statement-breakpoint
-- Match the published Drizzle projection, including its RETURNING list.
CREATE VIEW outpost_control_plane.api_keys WITH (security_barrier = true) AS
SELECT k.id, k.name, NULL::text AS key_hash, NULL::text AS key_prefix, k.scopes,
       k.created_by, k.last_used_at, k.expires_at, k.revoked_at, k.revoked_by, k.created_at
FROM outpost_control_plane.enrolled_keys e
JOIN public.api_keys k ON k.id = e.key_id
JOIN outpost_identity.bindings b ON b.key_id = e.key_id
JOIN public.users u ON u.id = e.owner_id
JOIN public.account_sessions s ON s.user_id = u.id
JOIN public.user_two_factor_settings f ON f.user_id = u.id
WHERE u.id = nullif(current_setting('outpost.owner_id', true),'')::uuid
  AND s.id = nullif(current_setting('outpost.session_id', true),'')::uuid
  AND u.status = 'active' AND u.role = 'user' AND u.email_verified_at IS NOT NULL
  AND s.revoked_at IS NULL AND s.expires_at > clock_timestamp()
  AND s.created_at > clock_timestamp() - interval '15 minutes' AND s.created_at <= clock_timestamp()
  AND s.created_at >= u.email_verified_at AND s.created_at >= u.password_updated_at
  AND f.enabled AND f.secret_encrypted IS NOT NULL AND s.created_at > f.enabled_at
  AND k.created_by IS NULL AND k.name = 'Outpost Server revocation check'
  AND k.scopes = ARRAY['metrics:read']::text[] AND b.scopes = k.scopes
  AND k.revoked_at IS NULL AND k.revoked_by IS NULL AND b.revoked_at IS NULL
  AND k.created_at <= clock_timestamp() AND e.enrolled_at <= clock_timestamp()
  AND k.expires_at > clock_timestamp() AND b.expires_at > clock_timestamp()
  AND k.expires_at <= k.created_at + interval '1 hour'
  AND NOT EXISTS (SELECT FROM outpost_control_plane.revocation_audit a WHERE a.key_id = e.key_id);
--> statement-breakpoint
CREATE FUNCTION outpost_control_plane.revoke_enrolled_key()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog AS $body$
DECLARE
  actor uuid := nullif(current_setting('outpost.owner_id', true),'')::uuid;
  sid uuid := nullif(current_setting('outpost.session_id', true),'')::uuid;
  revoked timestamptz;
BEGIN
  IF actor IS NULL OR sid IS NULL OR NEW.revoked_by IS DISTINCT FROM actor
     OR NEW.revoked_at IS NULL OR NEW.id IS DISTINCT FROM OLD.id THEN
    RAISE EXCEPTION 'Revocation denied' USING ERRCODE = '42501';
  END IF;

  -- Lock all authorities and recheck eligibility after any lock wait.
  PERFORM 1 FROM outpost_control_plane.enrolled_keys e
    JOIN public.api_keys k ON k.id = e.key_id
    JOIN outpost_identity.bindings b ON b.key_id = e.key_id
    JOIN public.users u ON u.id = e.owner_id
    JOIN public.account_sessions s ON s.user_id = u.id
    JOIN public.user_two_factor_settings f ON f.user_id = u.id
    WHERE k.id = OLD.id AND e.owner_id = actor AND s.id = sid
    FOR UPDATE OF k,b FOR SHARE OF e,u,s,f;
  IF NOT FOUND OR NOT EXISTS (SELECT FROM outpost_control_plane.api_keys v WHERE v.id = OLD.id) THEN
    RAISE EXCEPTION 'Revocation denied' USING ERRCODE = '42501';
  END IF;

  revoked := clock_timestamp();
  UPDATE public.api_keys k SET revoked_at = revoked, revoked_by = actor
    WHERE k.id = OLD.id AND k.revoked_at IS NULL AND k.expires_at > revoked;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Revocation denied' USING ERRCODE = '42501';
  END IF;
  UPDATE outpost_identity.bindings b SET revoked_at = revoked
    WHERE b.key_id = OLD.id AND b.revoked_at IS NULL AND b.expires_at > revoked;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Revocation denied' USING ERRCODE = '42501';
  END IF;
  INSERT INTO outpost_control_plane.revocation_audit(key_id, owner_id, session_id, revoked_at, reason)
    VALUES (OLD.id, actor, sid, revoked, 'G2 validation');
  NEW.revoked_at := revoked;
  NEW.revoked_by := actor;
  NEW.key_hash := NULL;
  NEW.key_prefix := NULL;
  PERFORM set_config('outpost.revoked_key', OLD.id::text, true);
  RETURN NEW;
END
$body$;
--> statement-breakpoint
REVOKE ALL ON FUNCTION outpost_control_plane.revoke_enrolled_key() FROM PUBLIC, outpost_control;
--> statement-breakpoint
CREATE TRIGGER revoke_enrolled_key INSTEAD OF UPDATE ON outpost_control_plane.api_keys
FOR EACH ROW EXECUTE FUNCTION outpost_control_plane.revoke_enrolled_key();
--> statement-breakpoint
REVOKE ALL ON outpost_control_plane.api_keys FROM PUBLIC, outpost_control;
--> statement-breakpoint
GRANT USAGE ON SCHEMA outpost_control_plane TO outpost_control;
--> statement-breakpoint
GRANT SELECT, UPDATE (revoked_at, revoked_by) ON outpost_control_plane.api_keys TO outpost_control;
