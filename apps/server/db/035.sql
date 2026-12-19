-- Apply once in one owner transaction after 034. No grants enabled by default.
DO $target$
BEGIN
  IF current_database()<>'outpost_server' OR current_user<>'neondb_owner'
    OR has_any_column_privilege('outpost_control','public.api_keys','SELECT,INSERT,UPDATE')
    OR has_schema_privilege('outpost_control','outpost_identity','USAGE') THEN
    RAISE EXCEPTION 'Unexpected MCP authority';
  END IF;
END
$target$;
--> statement-breakpoint
ALTER TABLE outpost_control_plane.operator_grants ADD COLUMN can_manage_mcp boolean NOT NULL DEFAULT false;
--> statement-breakpoint
CREATE SCHEMA outpost_mcp;
--> statement-breakpoint
REVOKE ALL ON SCHEMA outpost_mcp FROM PUBLIC;
--> statement-breakpoint
CREATE TABLE outpost_mcp.clients (
  key_id uuid PRIMARY KEY REFERENCES outpost_identity.bindings,
  service_id uuid UNIQUE NOT NULL REFERENCES outpost_identity.services,
  grant_id uuid NOT NULL REFERENCES outpost_control_plane.operator_grants,
  session_id uuid NOT NULL,
  revoked_session uuid
);
--> statement-breakpoint
REVOKE ALL ON outpost_mcp.clients FROM PUBLIC,outpost_control;
--> statement-breakpoint
CREATE VIEW outpost_mcp.projects WITH (security_barrier=true) AS
SELECT g.id,g.namespace_id,g.tenant_id,g.application_id,g.environment,g.expires_at,g.actor
FROM outpost_control_plane.operator_grants g
JOIN public.users u ON u.id=g.actor
JOIN public.account_sessions s ON s.user_id=u.id
JOIN public.user_two_factor_settings f ON f.user_id=u.id
WHERE g.can_manage_mcp AND g.revoked_at IS NULL AND g.expires_at>clock_timestamp()
 AND u.id=nullif(current_setting('outpost.owner_id',true),'')::uuid
 AND s.id=nullif(current_setting('outpost.session_id',true),'')::uuid
 AND u.status='active' AND u.role='user' AND u.email_verified_at IS NOT NULL
 AND s.revoked_at IS NULL AND s.expires_at>clock_timestamp()
 AND s.created_at>clock_timestamp()-interval '15 minutes' AND s.created_at<=clock_timestamp()
 AND s.created_at>=u.email_verified_at AND s.created_at>=u.password_updated_at
 AND f.enabled AND f.secret_encrypted IS NOT NULL AND s.created_at>f.enabled_at;
--> statement-breakpoint
-- Project grant id occupies created_by on reads only. Base table retains actual actor.
CREATE VIEW outpost_mcp.api_keys WITH (security_barrier=true) AS
SELECT k.id,k.name,NULL::text AS key_hash,NULL::text AS key_prefix,k.scopes,
 c.grant_id AS created_by,k.last_used_at,k.expires_at,k.revoked_at,k.revoked_by,k.created_at
FROM outpost_mcp.clients c JOIN public.api_keys k ON k.id=c.key_id
JOIN outpost_mcp.projects p ON p.id=c.grant_id AND p.actor=k.created_by
JOIN outpost_identity.services s ON s.service_id=c.service_id
WHERE (p.namespace_id,p.tenant_id,p.application_id,p.environment)=
 (s.namespace_id,s.tenant_id,s.application_id,s.environment)
 AND k.revoked_at IS NULL AND k.expires_at>clock_timestamp();
--> statement-breakpoint
CREATE FUNCTION outpost_mcp.manage() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $body$
DECLARE
  p outpost_mcp.projects%ROWTYPE;
  sid uuid := current_setting('outpost.session_id')::uuid;
  gid uuid;
  svc uuid := gen_random_uuid();
  rev uuid := gen_random_uuid();
  instant timestamptz;
BEGIN
  IF TG_OP='INSERT' THEN
    gid:=current_setting('outpost.mcp_grant')::uuid;
  ELSE
    gid:=OLD.created_by;
  END IF;
  PERFORM FROM outpost_control_plane.operator_grants g
    JOIN public.users u ON u.id=g.actor JOIN public.account_sessions a ON a.user_id=u.id
    JOIN public.user_two_factor_settings f ON f.user_id=u.id
    WHERE g.id=gid AND a.id=sid FOR SHARE OF g,u,a,f;
  SELECT * INTO STRICT p FROM outpost_mcp.projects WHERE id=gid;
  instant:=clock_timestamp();
  IF TG_OP='INSERT' THEN
    IF NEW.created_by IS DISTINCT FROM p.actor OR NEW.name IS NULL OR NEW.name !~ '^[a-zA-Z0-9_-]{1,48}$'
       OR NEW.scopes IS NULL OR cardinality(NEW.scopes) NOT BETWEEN 1 AND 6
       OR NOT (NEW.scopes <@ ARRAY['messages:send','messages:read','messages:replay',
            'metrics:read','templates:read','templates:preview']::text[])
       OR NEW.expires_at IS NULL OR NEW.expires_at<=instant OR NEW.expires_at>instant+interval '721 hours'
       OR NEW.key_prefix !~ '^sa_[A-Za-z0-9_-]{5}$' OR NEW.key_hash !~ '^\$2[aby]\$10\$[./A-Za-z0-9]{53}$'
    THEN RAISE EXCEPTION 'Invalid MCP key'; END IF;
    PERFORM op.dashboard_summary(p.namespace_id,p.tenant_id,p.application_id,p.environment);
    NEW.expires_at:=least(NEW.expires_at,p.expires_at,instant+interval '720 hours');
    INSERT INTO public.api_keys(name,key_hash,key_prefix,scopes,created_by,expires_at)
      VALUES(NEW.name,NEW.key_hash,NEW.key_prefix,NEW.scopes,p.actor,NEW.expires_at)
      RETURNING id,created_at INTO NEW.id,NEW.created_at;
    INSERT INTO outpost_identity.services(service_id,namespace_id,tenant_id,application_id,environment,audience,revision,enabled,expires_at)
      VALUES(svc,p.namespace_id,p.tenant_id,p.application_id,p.environment,'outpost-mcp',rev,true,NEW.expires_at);
    INSERT INTO outpost_identity.bindings(key_id,service_id,revision,scopes,expires_at)
      VALUES(NEW.id,svc,rev,NEW.scopes,NEW.expires_at);
    INSERT INTO outpost_mcp.clients(key_id,service_id,grant_id,session_id) VALUES(NEW.id,svc,gid,sid);
  ELSE
    IF NEW.revoked_by IS DISTINCT FROM p.actor OR NEW.revoked_at IS NULL THEN RAISE EXCEPTION 'Invalid revocation'; END IF;
    UPDATE public.api_keys SET revoked_at=instant,revoked_by=p.actor WHERE id=OLD.id AND revoked_at IS NULL;
    IF NOT FOUND THEN RAISE EXCEPTION 'Inactive key'; END IF;
    UPDATE outpost_identity.bindings SET revoked_at=instant WHERE key_id=OLD.id;
    UPDATE outpost_mcp.clients SET revoked_session=sid WHERE key_id=OLD.id;
  END IF;
  NEW.key_hash:=NULL;
  NEW.key_prefix:=NULL;
  RETURN NEW;
END
$body$;
--> statement-breakpoint
REVOKE ALL ON FUNCTION outpost_mcp.manage() FROM PUBLIC,outpost_control;
--> statement-breakpoint
CREATE TRIGGER manage INSTEAD OF INSERT OR UPDATE ON outpost_mcp.api_keys
FOR EACH ROW EXECUTE FUNCTION outpost_mcp.manage();
--> statement-breakpoint
GRANT USAGE ON SCHEMA outpost_mcp TO outpost_control;
--> statement-breakpoint
GRANT SELECT ON outpost_mcp.projects TO outpost_control;
--> statement-breakpoint
GRANT SELECT,INSERT,UPDATE(revoked_at,revoked_by)
  ON outpost_mcp.api_keys TO outpost_control;
--> statement-breakpoint
CREATE FUNCTION outpost_identity.mcp_bound(k uuid,svc uuid) RETURNS boolean
LANGUAGE sql SECURITY DEFINER SET search_path=pg_catalog AS $$
 SELECT EXISTS(SELECT FROM outpost_mcp.clients c
   JOIN outpost_control_plane.operator_grants g ON g.id=c.grant_id
   JOIN outpost_identity.services s ON s.service_id=c.service_id
   JOIN public.api_keys a ON a.id=c.key_id AND a.created_by=g.actor
   WHERE c.key_id=k AND c.service_id=svc AND c.revoked_session IS NULL
     AND g.can_manage_mcp AND g.revoked_at IS NULL AND g.expires_at>clock_timestamp()
     AND (g.namespace_id,g.tenant_id,g.application_id,g.environment)=
         (s.namespace_id,s.tenant_id,s.application_id,s.environment)
   FOR SHARE OF g)
$$;
--> statement-breakpoint
REVOKE ALL ON FUNCTION outpost_identity.mcp_bound(uuid,uuid) FROM PUBLIC;
--> statement-breakpoint
GRANT EXECUTE ON FUNCTION outpost_identity.mcp_bound(uuid,uuid) TO op_identity;
--> statement-breakpoint
-- The queue never receives key material or access to the verifier tables.
CREATE FUNCTION outpost_identity.live_review(k text,svc text,ns text,rev text,operation text)
RETURNS boolean LANGUAGE sql SECURITY DEFINER SET search_path=pg_catalog AS $$
 SELECT EXISTS(SELECT FROM outpost_identity.bindings b
   CROSS JOIN LATERAL outpost_identity.resolve(b.key_id,'outpost-mcp',b.scopes) r
   WHERE b.key_id=k::uuid AND r.service_id=svc::uuid AND r.namespace_id=ns
     AND r.revision=rev::uuid AND ('messages:'||operation)=ANY(b.scopes)
     AND outpost_identity.mcp_bound(b.key_id,r.service_id))
$$;
--> statement-breakpoint
REVOKE ALL ON FUNCTION outpost_identity.live_review(text,text,text,text,text) FROM PUBLIC;
--> statement-breakpoint
GRANT USAGE ON SCHEMA outpost_identity TO op_owner;
--> statement-breakpoint
GRANT EXECUTE ON FUNCTION outpost_identity.live_review(text,text,text,text,text) TO op_owner;
--> statement-breakpoint
SET LOCAL ROLE op_owner;
--> statement-breakpoint
CREATE INDEX reviewed_messages ON op.reviews(namespace_id,message_id) WHERE decision='approved';
--> statement-breakpoint
CREATE POLICY check_dispatch ON op.reviews FOR SELECT TO op_owner USING(namespace_id=op.scope());
--> statement-breakpoint
CREATE FUNCTION op.verify_review() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $check$
DECLARE r op.reviews;
BEGIN
  IF NEW.state='sending' AND OLD.state='queued' THEN
    IF NEW.namespace_id IS DISTINCT FROM op.scope() THEN RAISE EXCEPTION 'Scope denied'; END IF;
    FOR r IN SELECT * FROM op.reviews WHERE namespace_id=NEW.namespace_id AND message_id=NEW.id AND decision='approved'
    LOOP
      IF NOT outpost_identity.live_review(r.key_id,r.actor,r.namespace_id,r.revision,r.operation) THEN
        RAISE EXCEPTION 'Review authority unavailable' USING ERRCODE='PZ503';
      END IF;
    END LOOP;
  END IF;
  RETURN NEW;
END
$check$;
--> statement-breakpoint
REVOKE ALL ON FUNCTION op.verify_review() FROM PUBLIC;
--> statement-breakpoint
CREATE TRIGGER check_review BEFORE UPDATE OF state ON op.messages FOR EACH ROW EXECUTE FUNCTION op.verify_review();
--> statement-breakpoint
RESET ROLE;
