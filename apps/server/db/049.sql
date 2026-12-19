-- No live project is changed by installation.
DO $$ BEGIN
 IF current_database()<>'outpost_server' OR current_user<>'neondb_owner' THEN RAISE EXCEPTION 'Wrong target'; END IF;
END $$;
ALTER TABLE project_mail.projects ADD COLUMN full_delivery boolean NOT NULL DEFAULT false;
CREATE TABLE project_mail.event_sources(project text PRIMARY KEY REFERENCES project_mail.projects);
REVOKE ALL ON project_mail.event_sources FROM PUBLIC;
CREATE FUNCTION project_mail.release_accounts(ns text,actor uuid,sid uuid) RETURNS void
 LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $$
BEGIN
 PERFORM project_mail.guard(ns,actor,sid);
 IF EXISTS(SELECT FROM op.project_messages WHERE namespace_id=ns AND state IN ('queued','leased','signed','attempted','held'))
 OR NOT EXISTS(SELECT FROM project_mail.keys k JOIN public.api_keys a ON a.id=k.id WHERE k.project=ns
  AND a.revoked_at IS NULL AND a.scopes=ARRAY['messages:send'] AND (a.expires_at IS NULL OR a.expires_at>clock_timestamp()))
 THEN RAISE EXCEPTION 'Reconcile first'; END IF;
 UPDATE project_mail.projects SET full_delivery=true,revision=revision+1,limit_hour=60,
 streams=CASE WHEN EXISTS (SELECT FROM project_mail.event_sources WHERE project=ns) THEN ARRAY['account','waitlist','incident','emergency','alert'] ELSE ARRAY['account'] END
 WHERE slug=ns AND enabled AND NOT full_delivery AND streams=ARRAY['account']
 AND EXISTS(SELECT FROM project_mail.account_canaries WHERE project=ns)
 AND NOT EXISTS(SELECT FROM project_mail.pilots WHERE project=ns);
 IF NOT FOUND THEN RAISE EXCEPTION 'Denied'; END IF;
 INSERT INTO project_mail.audit(project,actor,action) VALUES(ns,actor,'full-delivery-authorized');
END $$;
REVOKE ALL ON FUNCTION project_mail.release_accounts(text,uuid,uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION project_mail.release_accounts(text,uuid,uuid) TO outpost_control;

CREATE FUNCTION project_mail.refresh_source(ns text,mac text,purpose text) RETURNS void
 LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $$
BEGIN
 PERFORM FROM project_mail.projects p WHERE p.slug=ns AND p.enabled AND p.full_delivery AND purpose=ANY(p.streams)
 FOR SHARE OF p;
 IF NOT FOUND THEN RAISE EXCEPTION 'Denied' USING ERRCODE='42501'; END IF;
 INSERT INTO project_mail.recipients VALUES(ns,mac,purpose,clock_timestamp()+interval '16 minutes')
 ON CONFLICT(project,recipient_mac,stream) DO UPDATE SET valid_until=excluded.valid_until;
END $$;
REVOKE ALL ON FUNCTION project_mail.refresh_source(text,text,text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION project_mail.refresh_source(text,text,text) TO outpost_control;
CREATE OR REPLACE FUNCTION project_mail.canary_state(ns text,actor uuid,sid uuid) RETURNS text
 LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $$
BEGIN
 PERFORM project_mail.guard(ns,actor,sid);
 RETURN (SELECT CASE WHEN p.full_delivery AND p.enabled THEN 'live' WHEN c.project IS NOT NULL AND p.enabled THEN 'active'
  WHEN c.project IS NOT NULL THEN 'stopped'
  WHEN NOT p.enabled AND t.recipient_mac IS NOT NULL THEN 'ready'
  ELSE 'unavailable' END FROM project_mail.projects p
  LEFT JOIN project_mail.account_canaries c ON c.project=p.slug
  LEFT JOIN project_mail.pilots t ON t.project=p.slug WHERE p.slug=ns);
END $$;
