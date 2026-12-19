-- Run once as the deployment owner in a single transaction after runtime.sql.
-- Secure Auth 0.15.0 control login only. Provision the password separately.
-- The host must enforce the owner allowlist, email verification and TOTP.
DO $target$
BEGIN
  IF current_database() <> 'outpost_server' OR current_user <> 'neondb_owner'
     OR to_regnamespace('op') IS NULL OR to_regnamespace('outpost_identity') IS NULL THEN
    RAISE EXCEPTION 'Unexpected control database or migration owner';
  END IF;
END
$target$;
--> statement-breakpoint
CREATE ROLE outpost_control LOGIN NOINHERIT;
--> statement-breakpoint
ALTER ROLE outpost_control IN DATABASE outpost_server SET search_path = pg_catalog, public;
--> statement-breakpoint
GRANT CONNECT ON DATABASE outpost_server TO outpost_control;
--> statement-breakpoint
GRANT USAGE ON SCHEMA public TO outpost_control;
--> statement-breakpoint
-- Drizzle emits defaults for all modeled columns on registration. Limit new
-- users to normal, unverified accounts. No admin role promotion or deletion.
ALTER TABLE public.users ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE POLICY control_lookup ON public.users FOR SELECT TO outpost_control USING (true);
--> statement-breakpoint
CREATE POLICY control_registration ON public.users FOR INSERT TO outpost_control
WITH CHECK (role = 'user' AND status = 'active' AND email_verified_at IS NULL AND auth_provider = 'credentials');
--> statement-breakpoint
CREATE POLICY control_verification ON public.users FOR UPDATE TO outpost_control
USING (status = 'active') WITH CHECK (status = 'active');
--> statement-breakpoint
GRANT SELECT, INSERT, UPDATE (password_hash, password_updated_at, email_verified_at, updated_at)
ON public.users TO outpost_control;
--> statement-breakpoint
GRANT INSERT ON public.audit_events TO outpost_control;
--> statement-breakpoint
GRANT SELECT ON public.passkey_credentials TO outpost_control;
--> statement-breakpoint
GRANT SELECT, INSERT, UPDATE (consumed_at), DELETE ON public.account_tokens TO outpost_control;
--> statement-breakpoint
GRANT SELECT, INSERT, UPDATE (revoked_at, last_used_at, browser, platform, device_type, ip_hash,
  ip_masked, user_agent_hash) ON public.account_sessions TO outpost_control;
--> statement-breakpoint
GRANT SELECT, INSERT, UPDATE (count, reset_at), DELETE ON public.rate_limit_buckets TO outpost_control;
--> statement-breakpoint
GRANT SELECT, INSERT, UPDATE (attempts, frozen_until, locked_at, last_attempt_at,
  unlocked_at, unlocked_by, user_id) ON public.login_attempt_counters TO outpost_control;
--> statement-breakpoint
GRANT SELECT, INSERT, UPDATE (enabled, secret_encrypted, pending_secret_encrypted, enabled_at, updated_at)
ON public.user_two_factor_settings TO outpost_control;
--> statement-breakpoint
GRANT SELECT, INSERT, UPDATE (used_at), DELETE ON public.user_two_factor_backup_codes TO outpost_control;
--> statement-breakpoint
GRANT SELECT, INSERT, UPDATE (consumed_at) ON public.user_two_factor_login_challenges,
  public.user_two_factor_login_tokens, public.user_two_factor_session_upgrades TO outpost_control;
--> statement-breakpoint
-- Verify effective permissions, including PUBLIC privileges, before any login is issued.
DO $boundary$
BEGIN
  IF has_database_privilege('outpost_control', 'outpost_showcase', 'CONNECT')
     OR has_schema_privilege('outpost_control', 'op', 'USAGE')
     OR has_schema_privilege('outpost_control', 'outpost_identity', 'USAGE')
     OR has_any_column_privilege('outpost_control', 'public.api_keys', 'SELECT,INSERT,UPDATE')
     OR has_table_privilege('outpost_control', 'public.api_keys', 'DELETE,TRUNCATE')
     OR has_column_privilege('outpost_control', 'public.users', 'role', 'UPDATE')
     OR EXISTS (SELECT FROM pg_auth_members WHERE member = 'outpost_control'::regrole) THEN
    RAISE EXCEPTION 'Unexpected control privileges';
  END IF;
END
$boundary$;
