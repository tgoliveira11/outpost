-- Single owner transaction after 037. No existing credential or grant is rewritten.
DO $$
BEGIN
 IF current_database()<>'outpost_server' OR current_user<>'neondb_owner'
   OR has_any_column_privilege('outpost_control','public.api_keys','SELECT,INSERT,UPDATE')
   OR has_schema_privilege('outpost_control','op','USAGE') THEN RAISE EXCEPTION 'Unexpected authority'; END IF;
END $$;
CREATE TABLE outpost_identity.showcase_permanent (
 key_id uuid PRIMARY KEY REFERENCES public.api_keys(id),
 service_id uuid NOT NULL REFERENCES outpost_identity.services,
 owner_id uuid NOT NULL REFERENCES public.users,
 service_revision uuid NOT NULL, service_expiry timestamptz NOT NULL,
 policy_id uuid NOT NULL UNIQUE, policy_digest bytea NOT NULL,
 retire_at timestamptz CHECK(isfinite(retire_at)), revoked_at timestamptz
);
REVOKE ALL ON outpost_identity.showcase_permanent FROM PUBLIC,outpost_control,op_identity;

SET LOCAL ROLE op_owner;
-- Validate a pinned source policy and produce a separate immutable revision.
-- Existing finite policies remain unchanged.
CREATE FUNCTION op.showcase_policy_copy(svc uuid,src uuid,pinned bytea,dst uuid,until_at timestamptz)
RETURNS bytea LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $$
DECLARE g jsonb;
BEGIN
 PERFORM set_config('op.namespace_id','outpost-showcase',true);
 SELECT grants INTO STRICT g FROM op.policies WHERE namespace_id='outpost-showcase' AND revision=src::text FOR SHARE;
 IF (g @> jsonb_build_object('enabled',true,'domainVerified',true,'serviceAccountId',svc,
   'provider','resend','account','outpost-showcase','sender','server@mail.tgoliveira11.tech',
   'purpose','showcase-identity','operator',false,'templateDigest',NULL)
   AND g->'scopes'='["messages:send"]'::jsonb AND g->'messageIds'='[]'::jsonb
   AND g->>'recipientMac' ~ '^[0-9a-f]{64}$'
   AND CASE WHEN pinned IS NULL THEN (g->>'expiresAt')::bigint>extract(epoch FROM clock_timestamp())*1000
     ELSE g @> '{"expiresAt":null,"neverExpires":true}'::jsonb
       AND sha256(convert_to(g::text,'UTF8'))=pinned END) IS NOT TRUE
 THEN RAISE EXCEPTION 'Policy unavailable'; END IF;
 IF dst IS NOT NULL THEN
   g:=CASE WHEN until_at IS NULL THEN g || '{"expiresAt":null,"neverExpires":true}'::jsonb
     ELSE (g-'neverExpires') || jsonb_build_object('expiresAt',floor(extract(epoch FROM until_at)*1000)::bigint) END;
   INSERT INTO op.policies(namespace_id,revision,grants) VALUES('outpost-showcase',dst::text,g);
 END IF;
 RETURN sha256(convert_to(g::text,'UTF8'));
END $$;
REVOKE ALL ON FUNCTION op.showcase_policy_copy(uuid,uuid,bytea,uuid,timestamptz) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION op.showcase_policy_copy(uuid,uuid,bytea,uuid,timestamptz) TO neondb_owner;
RESET ROLE;

CREATE FUNCTION outpost_identity.resolve_showcase(k uuid,aud text,requested text[])
RETURNS TABLE(service_id uuid,tenant_id text,application_id text,environment text,
 namespace_id text,revision uuid,until_at timestamptz,permanent boolean)
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $$
DECLARE p outpost_identity.showcase_permanent;
BEGIN
 IF aud IS DISTINCT FROM 'outpost-showcase-mail' OR requested IS DISTINCT FROM ARRAY['messages:send'] THEN RETURN; END IF;
 SELECT m.* INTO p FROM outpost_identity.showcase_permanent m WHERE m.key_id=k;
 IF NOT FOUND THEN
   RETURN QUERY SELECT r.*,false FROM outpost_identity.resolve(k,aud,requested) r
   JOIN outpost_control_plane.showcase_authority a ON (a.service_id,a.revision)=(r.service_id,r.revision)
   WHERE r.namespace_id='outpost-showcase' AND r.application_id='outpost-showcase'
     AND r.tenant_id='tgoliveira11' AND r.environment='production' FOR SHARE OF a;
   RETURN;
 END IF;
 SELECT m.* INTO p FROM outpost_identity.showcase_permanent m
 JOIN outpost_control_plane.showcase_authority a ON (a.owner_id,a.service_id,a.revision)=(m.owner_id,m.service_id,m.service_revision)
 JOIN outpost_identity.services s ON s.service_id=a.service_id AND s.revision=a.revision AND s.expires_at=m.service_expiry
 JOIN public.api_keys x ON x.id=m.key_id AND x.created_by=m.owner_id
 WHERE m.key_id=k AND s.enabled AND s.audience=aud AND x.scopes=requested
 AND s.namespace_id='outpost-showcase' AND s.application_id='outpost-showcase'
 AND s.tenant_id='tgoliveira11' AND s.environment='production'
 AND m.revoked_at IS NULL AND x.revoked_at IS NULL AND x.revoked_by IS NULL
 AND x.expires_at IS NOT DISTINCT FROM m.retire_at AND (m.retire_at IS NULL OR m.retire_at>clock_timestamp())
 AND NOT EXISTS (SELECT FROM outpost_identity.bindings b WHERE b.key_id=k)
 FOR SHARE OF a,s,x,m;
 IF NOT FOUND THEN RETURN; END IF;
 PERFORM op.showcase_policy_copy(p.service_id,p.policy_id,p.policy_digest,NULL,NULL);
 RETURN QUERY SELECT p.service_id,'tgoliveira11'::text,'outpost-showcase'::text,'production'::text,
   'outpost-showcase'::text,p.policy_id,p.retire_at,true;
END $$;
REVOKE ALL ON FUNCTION outpost_identity.resolve_showcase(uuid,text,text[]) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION outpost_identity.resolve_showcase(uuid,text,text[]) TO op_identity;

CREATE OR REPLACE FUNCTION outpost_control_plane.showcase_keys(actor uuid,sid uuid)
RETURNS TABLE(id uuid,name text,expires_at timestamptz,revoked_at timestamptz)
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $$
DECLARE svc outpost_identity.services;
BEGIN
 svc:=outpost_control_plane.showcase_guard(actor,sid);
 RETURN QUERY SELECT k.id,k.name,CASE WHEN p.key_id IS NOT NULL THEN least(k.expires_at,p.retire_at)
   ELSE least(k.expires_at,b.expires_at,svc.expires_at) END,coalesce(k.revoked_at,b.revoked_at,p.revoked_at)
 FROM public.api_keys k LEFT JOIN outpost_identity.bindings b ON b.key_id=k.id
 LEFT JOIN outpost_identity.showcase_permanent p ON p.key_id=k.id
 WHERE k.scopes=ARRAY['messages:send'] AND ((b.service_id=svc.service_id AND b.scopes=k.scopes)
 OR (p.service_id=svc.service_id AND p.owner_id=actor)) ORDER BY k.created_at DESC LIMIT 100;
END $$;

CREATE OR REPLACE FUNCTION outpost_control_plane.showcase_revoke(actor uuid,sid uuid,target uuid)
RETURNS boolean LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $$
DECLARE svc outpost_identity.services; instant timestamptz;
BEGIN
 svc:=outpost_control_plane.showcase_guard(actor,sid);
 PERFORM FROM public.api_keys k WHERE k.id=target AND k.revoked_at IS NULL AND k.scopes=ARRAY['messages:send'] FOR UPDATE;
 IF NOT FOUND THEN RETURN false; END IF;
 instant:=clock_timestamp();
 UPDATE outpost_identity.bindings SET revoked_at=instant WHERE key_id=target AND service_id=svc.service_id
  AND revision=svc.revision AND scopes=ARRAY['messages:send'] AND revoked_at IS NULL;
 IF NOT FOUND THEN
   UPDATE outpost_identity.showcase_permanent SET revoked_at=instant WHERE key_id=target AND service_id=svc.service_id
    AND owner_id=actor AND service_revision=svc.revision AND revoked_at IS NULL;
   IF NOT FOUND THEN RETURN false; END IF;
 END IF;
 PERFORM outpost_control_plane.showcase_guard(actor,sid);
 UPDATE public.api_keys SET revoked_by=actor,revoked_at=instant WHERE id=target;
 INSERT INTO outpost_control_plane.showcase_key_audit(actor,session_id,service_id,key_id,action)
 VALUES(actor,sid,svc.service_id,target,'revoke');
 RETURN true;
END $$;
CREATE OR REPLACE FUNCTION outpost_control_plane.showcase_issue()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $$
DECLARE actor uuid:=current_setting('outpost.owner_id')::uuid;
 sid uuid:=current_setting('outpost.session_id')::uuid;
 prior uuid:=nullif(current_setting('outpost.rotate_id'),'')::uuid;
 svc outpost_identity.services; active uuid[]; nxt uuid; instant timestamptz;
 permanent boolean:=coalesce(current_setting('outpost.never_expires',true)='true',false);
 marker outpost_identity.showcase_permanent; policy_id uuid; digest bytea;
BEGIN
 svc:=outpost_control_plane.showcase_guard(actor,sid);
 PERFORM FROM public.api_keys k JOIN outpost_identity.bindings b ON b.key_id=k.id
 WHERE b.service_id=svc.service_id AND b.revision=svc.revision FOR UPDATE OF b,k;
 instant:=clock_timestamp();
 IF NEW.created_by IS DISTINCT FROM actor OR NEW.name IS DISTINCT FROM 'Showcase identity mail'
   OR NEW.scopes IS DISTINCT FROM ARRAY['messages:send']
   OR permanent<>(NEW.expires_at IS NULL)
   OR NEW.expires_at<=instant OR NEW.expires_at>instant+interval '721 hours'
   OR NEW.key_prefix IS NULL OR NEW.key_prefix !~ '^sa_[A-Za-z0-9_-]{5}$'
   OR NEW.key_hash IS NULL OR NEW.key_hash !~ '^\$2[aby]\$10\$[./A-Za-z0-9]{53}$'
 THEN RAISE EXCEPTION 'Invalid key request'; END IF;
 SELECT array_agg(k.id) INTO active FROM public.api_keys k WHERE k.revoked_at IS NULL
 AND k.scopes=ARRAY['messages:send'] AND (k.expires_at IS NULL OR k.expires_at>instant)
 AND (EXISTS(SELECT FROM outpost_identity.bindings b WHERE b.key_id=k.id AND b.service_id=svc.service_id
        AND b.revision=svc.revision AND b.revoked_at IS NULL AND b.scopes=k.scopes
        AND b.expires_at>instant AND svc.expires_at>instant AND k.expires_at IS NOT NULL)
 OR EXISTS(SELECT FROM outpost_identity.showcase_permanent p WHERE p.key_id=k.id
        AND p.owner_id=actor AND p.service_id=svc.service_id AND p.service_revision=svc.revision
        AND p.revoked_at IS NULL AND p.retire_at IS NOT DISTINCT FROM k.expires_at));
 IF active IS DISTINCT FROM (CASE WHEN prior IS NULL THEN NULL::uuid[] ELSE ARRAY[prior] END)
 THEN RAISE EXCEPTION 'Stale rotation'; END IF;
 SELECT p.* INTO marker FROM outpost_identity.showcase_permanent p
 WHERE p.key_id=prior AND p.service_revision=svc.revision AND p.service_expiry=svc.expires_at
 AND p.service_id=svc.service_id AND p.owner_id=actor AND p.retire_at IS NULL AND p.revoked_at IS NULL FOR UPDATE;
 IF marker.key_id IS NULL AND (svc.expires_at<=instant OR EXISTS(
     SELECT FROM outpost_identity.showcase_permanent WHERE key_id=prior))
 THEN RAISE EXCEPTION 'Expired service or retiring key'; END IF;
 nxt:=svc.revision;
 IF permanent THEN
   policy_id:=gen_random_uuid();
   digest:=op.showcase_policy_copy(svc.service_id,coalesce(marker.policy_id,svc.revision),marker.policy_digest,policy_id,NULL);
 ELSE
   NEW.expires_at:=least(NEW.expires_at,instant+interval '720 hours');
   IF NEW.expires_at>svc.expires_at THEN
     UPDATE outpost_identity.services SET expires_at=NEW.expires_at WHERE service_id=svc.service_id RETURNING revision INTO STRICT nxt;
     PERFORM op.showcase_policy_copy(svc.service_id,coalesce(marker.policy_id,svc.revision),marker.policy_digest,nxt,NEW.expires_at);
     UPDATE outpost_control_plane.showcase_authority SET revision=nxt WHERE service_id=svc.service_id;
   END IF;
 END IF;
 IF marker.key_id IS NOT NULL THEN
   UPDATE outpost_identity.showcase_permanent SET retire_at=instant+interval '1 hour',service_revision=nxt,
     service_expiry=CASE WHEN nxt=svc.revision THEN svc.expires_at ELSE NEW.expires_at END WHERE key_id=prior;
   UPDATE public.api_keys SET expires_at=instant+interval '1 hour' WHERE id=prior;
 ELSIF prior IS NOT NULL THEN
   UPDATE outpost_identity.bindings SET revision=nxt,expires_at=least(expires_at,svc.expires_at,instant+interval '1 hour') WHERE key_id=prior;
   UPDATE public.api_keys SET expires_at=least(expires_at,svc.expires_at,instant+interval '1 hour') WHERE id=prior;
 END IF;
 PERFORM outpost_control_plane.showcase_guard(actor,sid);
 INSERT INTO public.api_keys(name,key_hash,key_prefix,scopes,created_by,expires_at)
 VALUES(NEW.name,NEW.key_hash,NEW.key_prefix,NEW.scopes,actor,NEW.expires_at)
 RETURNING id,created_at INTO NEW.id,NEW.created_at;
 IF permanent THEN
   INSERT INTO outpost_identity.showcase_permanent(key_id,service_id,owner_id,service_revision,service_expiry,policy_id,policy_digest)
   VALUES(NEW.id,svc.service_id,actor,nxt,svc.expires_at,policy_id,digest);
 ELSE
   INSERT INTO outpost_identity.bindings VALUES(NEW.id,svc.service_id,nxt,NEW.scopes,NEW.expires_at,NULL);
 END IF;
 INSERT INTO outpost_control_plane.showcase_key_audit(actor,session_id,service_id,key_id,previous_key,action)
 VALUES(actor,sid,svc.service_id,NEW.id,prior,
   (CASE WHEN prior IS NULL THEN 'issue' ELSE 'rotate' END)||(CASE WHEN permanent THEN '-permanent' ELSE '' END));
 NEW.key_prefix:=NULL; NEW.key_hash:=NULL; NEW.last_used_at:=NULL; NEW.revoked_at:=NULL; NEW.revoked_by:=NULL;
 RETURN NEW;
END $$;
