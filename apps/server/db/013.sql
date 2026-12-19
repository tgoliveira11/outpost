-- Review only. Requires the published Secure Auth migrations and a dedicated
-- authority owner. No role grants or changes to Secure Auth tables.
BEGIN;
CREATE SCHEMA outpost_identity;
REVOKE ALL ON SCHEMA outpost_identity FROM PUBLIC;

CREATE TABLE outpost_identity.services (
  service_id uuid PRIMARY KEY,
  namespace_id text NOT NULL CHECK (btrim(namespace_id) <> ''),
  tenant_id text NOT NULL CHECK (btrim(tenant_id) <> ''),
  application_id text NOT NULL CHECK (btrim(application_id) <> ''),
  environment text NOT NULL CHECK (btrim(environment) <> ''),
  audience text NOT NULL CHECK (btrim(audience) <> ''),
  revision uuid NOT NULL,
  enabled boolean NOT NULL DEFAULT false,
  expires_at timestamptz NOT NULL CHECK (isfinite(expires_at)),
  UNIQUE (service_id, revision)
);

CREATE TABLE outpost_identity.bindings (
  key_id uuid PRIMARY KEY REFERENCES public.api_keys(id),
  service_id uuid NOT NULL REFERENCES outpost_identity.services,
  revision uuid NOT NULL,
  scopes text[] NOT NULL CHECK (cardinality(scopes)>0 AND array_ndims(scopes)=1 AND array_position(scopes,NULL) IS NULL),
  expires_at timestamptz NOT NULL CHECK (isfinite(expires_at)),
  revoked_at timestamptz
);

-- Invalidate every previous binding on a grant or namespace change, even on rollback to an old value.
CREATE FUNCTION outpost_identity.invalidate() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog AS $$
BEGIN
  IF NEW IS DISTINCT FROM OLD THEN
    NEW.revision := gen_random_uuid();
  END IF;
  RETURN NEW;
END
$$;
REVOKE ALL ON FUNCTION outpost_identity.invalidate() FROM PUBLIC;
CREATE TRIGGER service_revision BEFORE UPDATE ON outpost_identity.services
FOR EACH ROW EXECUTE FUNCTION outpost_identity.invalidate();

-- The issuer owns the verifier. This function never returns key material.
CREATE FUNCTION outpost_identity.resolve(k uuid, aud text, requested text[])
RETURNS TABLE(service_id uuid, tenant_id text, application_id text, environment text,
              namespace_id text, revision uuid, until_at timestamptz)
LANGUAGE sql SECURITY DEFINER SET search_path = pg_catalog AS $$
  SELECT s.service_id,s.tenant_id,s.application_id,s.environment,s.namespace_id,s.revision,
         least(s.expires_at,b.expires_at,a.expires_at)
    FROM outpost_identity.bindings b
    JOIN outpost_identity.services s ON s.service_id=b.service_id AND s.revision=b.revision
    JOIN public.api_keys a ON a.id=b.key_id
   WHERE b.key_id=k AND s.enabled AND s.audience=aud
     AND b.scopes=requested AND a.scopes=requested
     AND b.revoked_at IS NULL AND a.revoked_at IS NULL
     AND a.expires_at IS NOT NULL AND a.expires_at <= a.created_at + interval '2160 hours'
     AND least(s.expires_at,b.expires_at,a.expires_at)>clock_timestamp()
   FOR SHARE OF s,b,a
$$;
REVOKE ALL ON FUNCTION outpost_identity.resolve(uuid,text,text[]) FROM PUBLIC;
COMMIT;
