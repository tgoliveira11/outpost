-- Apply in one owner transaction after 040. No traffic is enabled on install.
DO $$ BEGIN
 IF current_database()<>'outpost_server' OR current_user<>'neondb_owner' THEN RAISE EXCEPTION 'Wrong target'; END IF;
END $$;
CREATE SCHEMA project_mail;
REVOKE ALL ON SCHEMA project_mail FROM PUBLIC;
CREATE TABLE project_mail.projects (
 slug text PRIMARY KEY CHECK(slug ~ '^[a-z][a-z0-9-]{2,47}$' AND slug<>'outpost-showcase'),
 owner_id uuid NOT NULL REFERENCES public.users,
 environment text NOT NULL CHECK(environment IN ('production','development')),
 key_id text UNIQUE NOT NULL CHECK(key_id ~ '^v[1-9][0-9]*-[a-f0-9]{64}$'),
 domains text[] NOT NULL DEFAULT '{}', origins text[] NOT NULL DEFAULT '{}',
 settings jsonb NOT NULL DEFAULT '{}', streams text[] NOT NULL DEFAULT '{}',
 limit_hour int NOT NULL CHECK(limit_hour BETWEEN 1 AND 10000),
 enabled boolean NOT NULL DEFAULT false, revision int NOT NULL DEFAULT 1,
 CHECK(NOT enabled OR (cardinality(streams)>0 AND cardinality(domains)>0 AND cardinality(origins)>0
 AND settings ? 'defaultFrom' AND settings ? 'domains'))
);
-- Provision per-source eligibility separately from client bearer access.
CREATE TABLE project_mail.recipients (
 project text NOT NULL REFERENCES project_mail.projects,
 recipient_mac text NOT NULL CHECK(recipient_mac ~ '^[0-9a-f]{64}$'),
 stream text NOT NULL, valid_until timestamptz NOT NULL, PRIMARY KEY(project,recipient_mac,stream)
);
CREATE TABLE project_mail.keys (
 id uuid PRIMARY KEY REFERENCES public.api_keys, project text NOT NULL REFERENCES project_mail.projects,
 UNIQUE(project,id)
);
CREATE TABLE project_mail.audit (
 project text NOT NULL REFERENCES project_mail.projects, actor uuid NOT NULL,
 action text NOT NULL, object_id uuid, at timestamptz NOT NULL DEFAULT clock_timestamp()
);
REVOKE ALL ON ALL TABLES IN SCHEMA project_mail FROM PUBLIC;
CREATE FUNCTION project_mail.guard(ns text,actor uuid,sid uuid) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $$
BEGIN
 PERFORM FROM project_mail.projects p JOIN public.users u ON u.id=p.owner_id
 JOIN public.account_sessions s ON s.user_id=u.id JOIN public.user_two_factor_settings f ON f.user_id=u.id
 WHERE p.slug=ns AND p.owner_id=actor AND p.environment='production'
 AND u.status='active' AND u.role='user' AND s.id=sid AND s.revoked_at IS NULL
 AND s.expires_at>clock_timestamp() AND s.created_at BETWEEN clock_timestamp()-interval '15 minutes' AND clock_timestamp()
 AND s.created_at>=u.email_verified_at AND s.created_at>=u.password_updated_at
 AND f.enabled AND f.secret_encrypted IS NOT NULL AND s.created_at>f.enabled_at
 FOR UPDATE OF p FOR SHARE OF u,s,f;
 IF NOT FOUND THEN RAISE EXCEPTION 'Denied'; END IF;
END $$;
CREATE VIEW project_mail.api_keys WITH(security_barrier=true) AS
 SELECT id,name,NULL::text AS key_hash,NULL::text AS key_prefix,scopes,created_by,last_used_at,expires_at,revoked_at,revoked_by,created_at
 FROM public.api_keys WHERE false;
CREATE FUNCTION project_mail.issue() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $$
DECLARE ns text:=current_setting('outpost.project'); actor uuid:=current_setting('outpost.owner_id')::uuid;
 prior uuid:=nullif(current_setting('outpost.rotate_id'),'')::uuid; active uuid[];
BEGIN
 PERFORM project_mail.guard(ns,actor,current_setting('outpost.session_id')::uuid);
 IF NEW.created_by IS DISTINCT FROM actor OR NEW.scopes IS DISTINCT FROM ARRAY['messages:send']
 OR NEW.name IS DISTINCT FROM 'Project mail' OR NEW.key_hash IS NULL OR NEW.key_hash !~ '^\$2[aby]\$10\$[./A-Za-z0-9]{53}$'
 OR NEW.key_prefix IS NULL OR NEW.key_prefix !~ '^sa_[A-Za-z0-9_-]{5}$'
 OR (NEW.expires_at IS NULL AND current_setting('outpost.never_expires',true) IS DISTINCT FROM 'true')
 OR (NEW.expires_at IS NOT NULL AND NEW.expires_at NOT BETWEEN clock_timestamp() AND clock_timestamp()+interval '721 hours')
 THEN RAISE EXCEPTION 'Invalid credential'; END IF;
 SELECT array_agg(k.id) INTO active FROM project_mail.keys j JOIN public.api_keys k ON k.id=j.id
 WHERE j.project=ns AND k.revoked_at IS NULL AND (k.expires_at IS NULL OR k.expires_at>clock_timestamp());
 IF active IS DISTINCT FROM (CASE WHEN prior IS NULL THEN NULL::uuid[] ELSE ARRAY[prior] END)
 THEN RAISE EXCEPTION 'Invalid rotation'; END IF;
 IF prior IS NOT NULL THEN
  UPDATE public.api_keys SET expires_at=least(expires_at,clock_timestamp()+interval '1 hour') WHERE id=prior;
 END IF;
 INSERT INTO public.api_keys(name,key_hash,key_prefix,scopes,created_by,expires_at)
 VALUES(NEW.name,NEW.key_hash,NEW.key_prefix,NEW.scopes,actor,NEW.expires_at)
 RETURNING id,created_at INTO NEW.id,NEW.created_at;
 INSERT INTO project_mail.keys VALUES(NEW.id,ns);
 INSERT INTO project_mail.audit VALUES(ns,actor,CASE WHEN prior IS NULL THEN 'issue' ELSE 'rotate' END,NEW.id);
 NEW.key_prefix:=NULL; NEW.key_hash:=NULL; RETURN NEW;
END $$;
CREATE TRIGGER project_issue INSTEAD OF INSERT ON project_mail.api_keys FOR EACH ROW EXECUTE FUNCTION project_mail.issue();
CREATE FUNCTION project_mail.manage(ns text,actor uuid,sid uuid,target uuid DEFAULT NULL)
RETURNS TABLE(id uuid,expires_at timestamptz,revoked_at timestamptz)
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $$
BEGIN
 PERFORM project_mail.guard(ns,actor,sid);
 IF target IS NOT NULL THEN
  UPDATE public.api_keys k SET revoked_at=clock_timestamp(),revoked_by=actor FROM project_mail.keys j
  WHERE j.project=ns AND k.id=j.id AND j.id=target AND k.revoked_at IS NULL;
  IF NOT FOUND THEN RAISE EXCEPTION 'Denied'; END IF;
  INSERT INTO project_mail.audit VALUES(ns,actor,'revoke',target);
 END IF;
 RETURN QUERY SELECT k.id,k.expires_at,k.revoked_at FROM public.api_keys k JOIN project_mail.keys j ON j.id=k.id
 WHERE j.project=ns ORDER BY k.created_at DESC;
END $$;
CREATE FUNCTION project_mail.configure(ns text,actor uuid,sid uuid,expected int,patch jsonb)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $$
DECLARE p project_mail.projects;
BEGIN
 PERFORM project_mail.guard(ns,actor,sid);
 SELECT * INTO STRICT p FROM project_mail.projects WHERE slug=ns;
 IF patch IS NOT NULL THEN
  IF expected IS DISTINCT FROM p.revision OR
    (jsonb_typeof(patch->'domains')='array' AND to_jsonb(p.domains) @> (patch->'domains')
     AND (patch->'domains') ? split_part(patch#>>'{defaultFrom,email}','@',2)
     AND jsonb_typeof(patch->'custom')='boolean' AND jsonb_typeof(patch->'replies')='boolean') IS NOT TRUE
    THEN RAISE EXCEPTION 'Invalid sender policy'; END IF;
  UPDATE project_mail.projects SET settings=patch,revision=revision+1 WHERE slug=ns RETURNING * INTO p;
  INSERT INTO project_mail.audit VALUES(ns,actor,'settings',NULL);
 END IF;
 RETURN jsonb_build_object('project',ns,'available',p.domains,'policy',p.settings,'revision',p.revision);
END $$;
CREATE FUNCTION project_mail.owned(actor uuid) RETURNS SETOF text LANGUAGE sql SECURITY DEFINER SET search_path=pg_catalog AS $$
 SELECT slug FROM project_mail.projects WHERE owner_id=actor AND environment='production' ORDER BY slug
$$;
REVOKE EXECUTE ON ALL FUNCTIONS IN SCHEMA project_mail FROM PUBLIC;
GRANT USAGE ON SCHEMA project_mail TO outpost_control;
GRANT SELECT,INSERT ON project_mail.api_keys TO outpost_control;
GRANT EXECUTE ON FUNCTION project_mail.manage(text,uuid,uuid,uuid),project_mail.owned(uuid),project_mail.configure(text,uuid,uuid,int,jsonb) TO outpost_control;

CREATE TABLE project_mail.source_versions (
 project text NOT NULL REFERENCES project_mail.projects,
 stream text NOT NULL, revision bigint NOT NULL CHECK(revision>0), PRIMARY KEY(project,stream)
);
REVOKE ALL ON project_mail.source_versions FROM PUBLIC;
