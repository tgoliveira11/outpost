-- Operator-enrolled projects only. Initial pilots cannot be renewed through the panel.
DO $$ BEGIN
 IF current_database()<>'outpost_server' OR current_user<>'neondb_owner' THEN RAISE EXCEPTION 'Wrong target'; END IF;
END $$;
CREATE TABLE project_mail.pilots (
 project text PRIMARY KEY REFERENCES project_mail.projects,
 valid_until timestamptz,
 recipient_mac text CHECK(recipient_mac ~ '^[0-9a-f]{64}$'),
 CHECK((valid_until IS NULL)=(recipient_mac IS NULL))
);
REVOKE ALL ON project_mail.pilots FROM PUBLIC;
CREATE FUNCTION project_mail.authorize_pilot(ns text,actor uuid,sid uuid,mac text) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $$
DECLARE cutoff timestamptz:=transaction_timestamp()+interval '30 minutes';
BEGIN
 PERFORM project_mail.guard(ns,actor,sid);
 IF NOT EXISTS(SELECT FROM project_mail.projects p WHERE p.slug=ns AND p.owner_id=actor AND NOT p.enabled
  AND p.streams=ARRAY['account'] AND p.limit_hour=1 AND cardinality(p.domains)=1
  AND p.settings->>'custom'='false' AND p.settings->>'replies'='false')
 OR EXISTS(SELECT FROM project_mail.recipients WHERE project=ns)
 OR EXISTS(SELECT FROM project_mail.source_versions WHERE project=ns)
 OR EXISTS(SELECT FROM op.project_messages WHERE namespace_id=ns)
 OR (SELECT count(*) FROM project_mail.keys k JOIN public.api_keys a ON a.id=k.id WHERE k.project=ns
  AND a.created_by=actor AND a.revoked_at IS NULL AND a.scopes=ARRAY['messages:send']
  AND (a.expires_at IS NULL OR a.expires_at>cutoff))<>1
 OR op.resend_blocked(ns,mac) THEN RAISE EXCEPTION 'Pilot unavailable'; END IF;
 UPDATE project_mail.pilots SET valid_until=cutoff, recipient_mac=mac WHERE project=ns AND valid_until IS NULL;
 IF NOT FOUND THEN RAISE EXCEPTION 'Pilot unavailable'; END IF;
 INSERT INTO project_mail.recipients VALUES(ns,mac,'account',cutoff);
 UPDATE project_mail.projects SET enabled=true,revision=revision+1 WHERE slug=ns;
 INSERT INTO project_mail.audit(project,actor,action) VALUES(ns,actor,'pilot-authorized');
END $$;
REVOKE ALL ON FUNCTION project_mail.authorize_pilot(text,uuid,uuid,text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION project_mail.authorize_pilot(text,uuid,uuid,text) TO outpost_control;
CREATE FUNCTION project_mail.pin_pilot() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $$
DECLARE pilot project_mail.pilots;
BEGIN
 IF TG_OP='UPDATE' AND OLD.project IS DISTINCT FROM NEW.project THEN RAISE EXCEPTION 'Invalid scope'; END IF;
 SELECT * INTO pilot FROM project_mail.pilots WHERE project=NEW.project;
 IF FOUND AND (pilot.valid_until IS NULL OR NEW.valid_until>pilot.valid_until
 OR NEW.recipient_mac IS DISTINCT FROM pilot.recipient_mac OR NEW.stream<>'account')
 THEN RAISE EXCEPTION 'Pilot locked'; END IF;
 RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION project_mail.pin_pilot() FROM PUBLIC;
CREATE TRIGGER pin_pilot BEFORE INSERT OR UPDATE ON project_mail.recipients
 FOR EACH ROW EXECUTE FUNCTION project_mail.pin_pilot();
