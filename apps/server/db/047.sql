-- Archived pilot enrollment is immutable to application roles.
DO $$ BEGIN
 IF current_database()<>'outpost_server' OR current_user<>'neondb_owner' THEN RAISE EXCEPTION 'Wrong target'; END IF;
END $$;
CREATE TABLE project_mail.account_canaries (
 project text PRIMARY KEY REFERENCES project_mail.projects,
 recipient_mac text NOT NULL CHECK(recipient_mac ~ '^[0-9a-f]{64}$'),
 pilot_deadline timestamptz NOT NULL,
 authorized_at timestamptz NOT NULL DEFAULT clock_timestamp()
);
REVOKE ALL ON project_mail.account_canaries FROM PUBLIC;
CREATE FUNCTION project_mail.start_canary(ns text,actor uuid,sid uuid,mac text) RETURNS void
 LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $$
DECLARE cutoff timestamptz;
BEGIN
 PERFORM project_mail.guard(ns,actor,sid);
 SELECT t.valid_until INTO STRICT cutoff FROM project_mail.pilots t JOIN project_mail.projects p ON p.slug=t.project
 WHERE t.project=ns AND t.recipient_mac=mac AND NOT p.enabled AND p.streams=ARRAY['account']
 AND EXISTS(SELECT FROM project_mail.audit WHERE project=ns AND action='pilot-closed' AND project_mail.audit.actor=$2)
 AND NOT EXISTS(SELECT FROM project_mail.recipients WHERE project=ns)
 AND NOT EXISTS(SELECT FROM project_mail.source_versions WHERE project=ns)
 AND NOT op.resend_blocked(ns,mac) FOR UPDATE OF t;
 INSERT INTO project_mail.account_canaries(project,recipient_mac,pilot_deadline) VALUES(ns,mac,cutoff);
 DELETE FROM project_mail.pilots WHERE project=ns;
 UPDATE project_mail.projects SET enabled=true,revision=revision+1,limit_hour=6 WHERE slug=ns;
 INSERT INTO project_mail.audit(project,actor,action) VALUES(ns,actor,'account-canary-started');
END $$;
REVOKE ALL ON FUNCTION project_mail.start_canary(text,uuid,uuid,text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION project_mail.start_canary(text,uuid,uuid,text) TO outpost_control;

-- Only the previously approved MAC can be refreshed, independently of the sending key.
CREATE FUNCTION project_mail.refresh_canary(ns text,mac text) RETURNS void
 LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $$
BEGIN
 PERFORM FROM project_mail.account_canaries c JOIN project_mail.projects p ON p.slug=c.project
 WHERE c.project=ns AND c.recipient_mac=mac AND p.enabled AND p.streams=ARRAY['account'] FOR SHARE OF p;
 IF NOT FOUND THEN RAISE EXCEPTION 'Denied' USING ERRCODE='42501'; END IF;
 INSERT INTO project_mail.recipients VALUES(ns,mac,'account',clock_timestamp()+interval '16 minutes')
 ON CONFLICT(project,recipient_mac,stream) DO UPDATE SET valid_until=excluded.valid_until;
END $$;
REVOKE ALL ON FUNCTION project_mail.refresh_canary(text,text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION project_mail.refresh_canary(text,text) TO outpost_control;

CREATE FUNCTION project_mail.stop_canary(ns text,actor uuid,sid uuid) RETURNS void
 LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $$
BEGIN
 PERFORM project_mail.guard(ns,actor,sid);
 UPDATE project_mail.projects SET enabled=false,revision=revision+1
 WHERE slug=ns AND enabled AND EXISTS(SELECT FROM project_mail.account_canaries WHERE project=ns);
 IF NOT FOUND THEN RAISE EXCEPTION 'Denied'; END IF;
 DELETE FROM project_mail.recipients WHERE project=ns;
 INSERT INTO project_mail.audit(project,actor,action) VALUES(ns,actor,'account-canary-stopped');
END $$;
REVOKE ALL ON FUNCTION project_mail.stop_canary(text,uuid,uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION project_mail.stop_canary(text,uuid,uuid) TO outpost_control;
