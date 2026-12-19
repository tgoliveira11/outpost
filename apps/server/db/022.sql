-- Run once inside an owner transaction after 021. Telemetry never grants access.
DO $target$
BEGIN
  IF current_database()<>'outpost_server' OR current_user<>'neondb_owner'
     OR NOT has_schema_privilege('op_identity','outpost_identity','USAGE') THEN
    RAISE EXCEPTION 'Unexpected telemetry target';
  END IF;
END
$target$;
--> statement-breakpoint
CREATE TABLE outpost_identity.usage_minutes (
  key_id uuid NOT NULL REFERENCES outpost_identity.bindings(key_id) ON DELETE CASCADE,
  minute_at timestamptz NOT NULL,
  last_used_at timestamptz NOT NULL,
  PRIMARY KEY (key_id,minute_at)
);
--> statement-breakpoint
REVOKE ALL ON outpost_identity.usage_minutes FROM PUBLIC, op_identity;
--> statement-breakpoint
CREATE FUNCTION outpost_identity.record_usage(k uuid, observed timestamptz) RETURNS void
LANGUAGE sql SECURITY DEFINER SET search_path = pg_catalog AS $$
  INSERT INTO outpost_identity.usage_minutes AS m (key_id,minute_at,last_used_at)
  SELECT b.key_id,date_trunc('minute',observed,'UTC'),observed
  FROM outpost_identity.bindings b JOIN public.api_keys a ON b.key_id=a.id
  WHERE b.key_id=k AND a.last_used_at IS NOT NULL
    AND observed BETWEEN statement_timestamp()-interval '24 hours' AND statement_timestamp()
    AND observed >= a.created_at
    AND observed < least(a.expires_at,b.expires_at,a.revoked_at,b.revoked_at)
  ON CONFLICT (key_id,minute_at) DO UPDATE SET last_used_at=excluded.last_used_at
  WHERE m.last_used_at<excluded.last_used_at
$$;
--> statement-breakpoint
REVOKE ALL ON FUNCTION outpost_identity.record_usage(uuid,timestamptz) FROM PUBLIC;
--> statement-breakpoint
GRANT EXECUTE ON FUNCTION outpost_identity.record_usage(uuid,timestamptz) TO op_identity;
