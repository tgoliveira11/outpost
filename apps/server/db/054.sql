-- Login credentials only. Service Vault credentials are held separately.
DO $target$
BEGIN
  IF current_database() <> 'outpost_server' OR current_user <> 'neondb_owner'
     OR to_regnamespace('op') IS NULL OR to_regnamespace('outpost_identity') IS NULL THEN
    RAISE EXCEPTION 'Unexpected control database or migration owner';
  END IF;
END
$target$;
--> statement-breakpoint
GRANT INSERT, UPDATE (counter, counter_revision, last_used_at, revoked_at)
ON public.passkey_credentials TO outpost_control;
--> statement-breakpoint
GRANT SELECT, INSERT, DELETE ON public.webauthn_challenges TO outpost_control;
