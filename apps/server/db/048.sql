-- Read only the state of the caller's own account cohort.
DO $$ BEGIN
 IF current_database()<>'outpost_server' OR current_user<>'neondb_owner' THEN RAISE EXCEPTION 'Wrong target'; END IF;
END $$;
CREATE FUNCTION project_mail.canary_state(ns text,actor uuid,sid uuid) RETURNS text
 LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $$
BEGIN
 PERFORM project_mail.guard(ns,actor,sid);
 RETURN (SELECT CASE WHEN c.project IS NOT NULL AND p.enabled THEN 'active'
  WHEN c.project IS NOT NULL THEN 'stopped'
  WHEN NOT p.enabled AND t.recipient_mac IS NOT NULL THEN 'ready'
  ELSE 'unavailable' END FROM project_mail.projects p
  LEFT JOIN project_mail.account_canaries c ON c.project=p.slug
  LEFT JOIN project_mail.pilots t ON t.project=p.slug WHERE p.slug=ns);
END $$;
REVOKE ALL ON FUNCTION project_mail.canary_state(text,uuid,uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION project_mail.canary_state(text,uuid,uuid) TO outpost_control;
