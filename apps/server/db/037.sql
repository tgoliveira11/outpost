-- Owner transaction after 017. A separate provisioning transaction pins the
-- verified owner and the one application service. The host checks signed MFA.
DO $$
BEGIN
 IF current_database()<>'outpost_server' OR current_user<>'neondb_owner'
   OR has_any_column_privilege('outpost_control','public.api_keys','SELECT,INSERT,UPDATE')
   OR has_schema_privilege('outpost_control','op','USAGE') THEN RAISE EXCEPTION 'Unexpected authority'; END IF;
END $$;
CREATE TABLE outpost_control_plane.showcase_authority (
 owner_id uuid NOT NULL REFERENCES public.users,
 service_id uuid PRIMARY KEY REFERENCES outpost_identity.services,
 revision uuid NOT NULL
);
CREATE UNIQUE INDEX single_showcase_authority ON outpost_control_plane.showcase_authority ((true));
CREATE TABLE outpost_control_plane.showcase_key_audit (
 actor uuid NOT NULL, session_id uuid NOT NULL, service_id uuid NOT NULL,
 key_id uuid NOT NULL, previous_key uuid, action text NOT NULL,
 happened_at timestamptz NOT NULL DEFAULT clock_timestamp(), PRIMARY KEY(key_id,action)
);
REVOKE ALL ON outpost_control_plane.showcase_authority,outpost_control_plane.showcase_key_audit FROM PUBLIC,outpost_control;

CREATE FUNCTION outpost_control_plane.showcase_guard(actor uuid,sid uuid)
RETURNS outpost_identity.services LANGUAGE plpgsql SET search_path=pg_catalog AS $$
DECLARE svc outpost_identity.services;
BEGIN
 SELECT s.* INTO STRICT svc FROM outpost_control_plane.showcase_authority a
 JOIN outpost_identity.services s ON s.service_id=a.service_id AND s.revision=a.revision
 WHERE a.owner_id=actor AND a.service_id=nullif(current_setting('outpost.showcase_service_id',true),'')::uuid
 AND s.namespace_id='outpost-showcase' AND s.tenant_id='tgoliveira11' AND s.application_id='outpost-showcase'
 AND s.environment='production' AND s.audience='outpost-showcase-mail' AND s.enabled
 FOR UPDATE OF a,s;
 PERFORM FROM public.users u JOIN public.account_sessions c ON c.user_id=u.id
 JOIN public.user_two_factor_settings f ON f.user_id=u.id
 WHERE u.id=actor AND c.id=sid AND u.status='active' AND u.role='user'
 AND c.created_at>=u.email_verified_at AND c.created_at>=u.password_updated_at
 AND c.created_at>clock_timestamp()-interval '15 minutes' AND c.created_at<=clock_timestamp()
 AND c.revoked_at IS NULL AND c.expires_at>clock_timestamp()
 AND f.enabled AND f.secret_encrypted IS NOT NULL AND c.created_at>f.enabled_at
 FOR SHARE OF u,c,f;
 IF NOT FOUND THEN RAISE EXCEPTION 'Invalid session'; END IF;
 RETURN svc;
END $$;

-- Keep op table privileges with op_owner. Never extend a disabled or altered grant.
SET LOCAL ROLE op_owner;
CREATE FUNCTION op.showcase_renew(svc uuid,prev uuid,nxt uuid,until_at timestamptz)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $$
DECLARE g jsonb;
BEGIN
 PERFORM set_config('op.namespace_id','outpost-showcase',true);
 SELECT grants INTO STRICT g FROM op.policies WHERE namespace_id='outpost-showcase' AND revision=prev::text FOR SHARE;
 IF (g @> jsonb_build_object('enabled',true,'domainVerified',true,'serviceAccountId',svc,
   'provider','resend','account','outpost-showcase','sender','server@mail.tgoliveira11.tech',
   'purpose','showcase-identity','operator',false,'templateDigest',NULL)
   AND g->'scopes'='["messages:send"]'::jsonb AND g->'messageIds'='[]'::jsonb
   AND g->>'recipientMac' ~ '^[0-9a-f]{64}$'
   AND (g->>'expiresAt')::bigint>extract(epoch FROM clock_timestamp())*1000) IS NOT TRUE
 THEN RAISE EXCEPTION 'Policy unavailable'; END IF;
 INSERT INTO op.policies(namespace_id,revision,grants)
 VALUES('outpost-showcase',nxt::text,jsonb_set(g,'{expiresAt}',to_jsonb(floor(extract(epoch FROM until_at)*1000)::bigint)));
END $$;
REVOKE ALL ON FUNCTION op.showcase_renew(uuid,uuid,uuid,timestamptz) FROM PUBLIC;
GRANT USAGE ON SCHEMA op TO neondb_owner;
GRANT EXECUTE ON FUNCTION op.showcase_renew(uuid,uuid,uuid,timestamptz) TO neondb_owner;
RESET ROLE;

CREATE FUNCTION outpost_control_plane.showcase_keys(actor uuid,sid uuid)
RETURNS TABLE(id uuid,name text,expires_at timestamptz,revoked_at timestamptz)
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $$
DECLARE svc outpost_identity.services;
BEGIN
 svc:=outpost_control_plane.showcase_guard(actor,sid);
 RETURN QUERY SELECT k.id,k.name,least(k.expires_at,b.expires_at,svc.expires_at),
 coalesce(k.revoked_at,b.revoked_at) FROM public.api_keys k
 JOIN outpost_identity.bindings b ON b.key_id=k.id WHERE b.service_id=svc.service_id
 AND k.scopes=ARRAY['messages:send'] AND b.scopes=k.scopes
 ORDER BY k.created_at DESC LIMIT 100;
END $$;

CREATE FUNCTION outpost_control_plane.showcase_revoke(actor uuid,sid uuid,target uuid)
RETURNS boolean LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $$
DECLARE svc outpost_identity.services; instant timestamptz;
BEGIN
 svc:=outpost_control_plane.showcase_guard(actor,sid);
 PERFORM FROM public.api_keys k JOIN outpost_identity.bindings b ON b.key_id=k.id
 WHERE k.id=target AND b.service_id=svc.service_id AND b.revision=svc.revision AND b.revoked_at IS NULL
 AND k.revoked_at IS NULL AND k.scopes=ARRAY['messages:send'] AND b.scopes=k.scopes FOR UPDATE OF k,b;
 IF NOT FOUND THEN RETURN false; END IF;
 PERFORM outpost_control_plane.showcase_guard(actor,sid);
 instant:=clock_timestamp();
 UPDATE public.api_keys SET revoked_by=actor,revoked_at=instant WHERE id=target;
 UPDATE outpost_identity.bindings SET revoked_at=instant WHERE key_id=target;
 INSERT INTO outpost_control_plane.showcase_key_audit(actor,session_id,service_id,key_id,action)
 VALUES(actor,sid,svc.service_id,target,'revoke');
 RETURN true;
END $$;

CREATE FUNCTION outpost_control_plane.showcase_issue()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $$
DECLARE actor uuid:=current_setting('outpost.owner_id')::uuid;
 sid uuid:=current_setting('outpost.session_id')::uuid;
 prior uuid:=nullif(current_setting('outpost.rotate_id'),'')::uuid;
 svc outpost_identity.services; active uuid[]; nxt uuid; instant timestamptz;
BEGIN
 svc:=outpost_control_plane.showcase_guard(actor,sid);
 PERFORM FROM public.api_keys k JOIN outpost_identity.bindings b ON b.key_id=k.id
 WHERE b.service_id=svc.service_id AND b.revision=svc.revision FOR UPDATE OF b,k;
 instant:=clock_timestamp();
 IF NEW.created_by IS DISTINCT FROM actor OR NEW.name IS DISTINCT FROM 'Showcase identity mail'
   OR NEW.scopes IS DISTINCT FROM ARRAY['messages:send'] OR NEW.expires_at IS NULL
   OR NEW.expires_at<=instant OR NEW.expires_at>instant+interval '721 hours'
   OR NEW.key_prefix IS NULL OR NEW.key_prefix !~ '^sa_[A-Za-z0-9_-]{5}$'
   OR NEW.key_hash IS NULL OR NEW.key_hash !~ '^\$2[aby]\$10\$[./A-Za-z0-9]{53}$'
   OR svc.expires_at<=instant THEN RAISE EXCEPTION 'Invalid key request'; END IF;
 SELECT array_agg(k.id) INTO active FROM public.api_keys k JOIN outpost_identity.bindings b ON b.key_id=k.id
 WHERE b.service_id=svc.service_id AND b.revision=svc.revision AND b.revoked_at IS NULL AND k.revoked_at IS NULL
 AND k.scopes=ARRAY['messages:send'] AND b.scopes=k.scopes AND least(b.expires_at,k.expires_at)>instant;
 IF active IS DISTINCT FROM (CASE WHEN prior IS NULL THEN NULL::uuid[] ELSE ARRAY[prior] END)
 THEN RAISE EXCEPTION 'Stale rotation'; END IF;
 NEW.expires_at:=least(NEW.expires_at,instant+interval '720 hours');
 IF NEW.expires_at>svc.expires_at THEN
   UPDATE outpost_identity.services SET expires_at=NEW.expires_at WHERE service_id=svc.service_id RETURNING revision INTO STRICT nxt;
   PERFORM op.showcase_renew(svc.service_id,svc.revision,nxt,NEW.expires_at);
   UPDATE outpost_control_plane.showcase_authority SET revision=nxt WHERE service_id=svc.service_id;
 ELSE nxt:=svc.revision;
 END IF;
 IF prior IS NOT NULL THEN
   UPDATE outpost_identity.bindings SET revision=nxt,expires_at=least(expires_at,svc.expires_at,instant+interval '1 hour') WHERE key_id=prior;
   UPDATE public.api_keys SET expires_at=least(expires_at,svc.expires_at,instant+interval '1 hour') WHERE id=prior;
 END IF;
 PERFORM outpost_control_plane.showcase_guard(actor,sid);
 INSERT INTO public.api_keys(name,key_hash,key_prefix,scopes,created_by,expires_at)
 VALUES(NEW.name,NEW.key_hash,NEW.key_prefix,NEW.scopes,actor,NEW.expires_at)
 RETURNING id,created_at INTO NEW.id,NEW.created_at;
 INSERT INTO outpost_identity.bindings VALUES(NEW.id,svc.service_id,nxt,NEW.scopes,NEW.expires_at,NULL);
 INSERT INTO outpost_control_plane.showcase_key_audit(actor,session_id,service_id,key_id,previous_key,action)
 VALUES(actor,sid,svc.service_id,NEW.id,prior,CASE WHEN prior IS NULL THEN 'issue' ELSE 'rotate' END);
 NEW.key_prefix:=NULL; NEW.key_hash:=NULL; NEW.last_used_at:=NULL; NEW.revoked_at:=NULL; NEW.revoked_by:=NULL;
 RETURN NEW;
END $$;
CREATE TRIGGER showcase_issue INSTEAD OF INSERT ON outpost_control_plane.api_keys
FOR EACH ROW EXECUTE FUNCTION outpost_control_plane.showcase_issue();
REVOKE ALL ON FUNCTION outpost_control_plane.showcase_guard(uuid,uuid),outpost_control_plane.showcase_issue(),
 outpost_control_plane.showcase_keys(uuid,uuid),outpost_control_plane.showcase_revoke(uuid,uuid,uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION outpost_control_plane.showcase_keys(uuid,uuid),outpost_control_plane.showcase_revoke(uuid,uuid,uuid) TO outpost_control;
GRANT INSERT ON outpost_control_plane.api_keys TO outpost_control;
