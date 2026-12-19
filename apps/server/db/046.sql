-- A pilot must never overlap with key rotation. Revocation always remains available.
DO $$ BEGIN
 IF current_database()<>'outpost_server' OR current_user<>'neondb_owner' THEN RAISE EXCEPTION 'Wrong target'; END IF;
END $$;
CREATE FUNCTION project_mail.freeze_pilot_credentials() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $$
BEGIN
 IF TG_TABLE_NAME='keys' THEN
  IF EXISTS(SELECT FROM project_mail.pilots WHERE project=NEW.project AND valid_until>clock_timestamp())
  THEN RAISE EXCEPTION 'Pilot in progress'; END IF;
 ELSIF NEW.valid_until IS NOT NULL AND
  (SELECT count(*) FROM project_mail.keys k JOIN public.api_keys a ON a.id=k.id
    WHERE k.project=NEW.project AND a.revoked_at IS NULL AND (a.expires_at IS NULL OR a.expires_at>clock_timestamp()))<>1
 THEN RAISE EXCEPTION 'Pilot requires one credential';
 END IF;
 RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION project_mail.freeze_pilot_credentials() FROM PUBLIC;
CREATE TRIGGER pilot_key_lock BEFORE INSERT ON project_mail.keys FOR EACH ROW EXECUTE FUNCTION project_mail.freeze_pilot_credentials();
CREATE TRIGGER pilot_key_check BEFORE UPDATE ON project_mail.pilots FOR EACH ROW EXECUTE FUNCTION project_mail.freeze_pilot_credentials();
CREATE FUNCTION project_mail.pilot_active(actor uuid, sid uuid) RETURNS boolean LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $$
DECLARE ns text; total int:=0;
BEGIN
 FOR ns IN SELECT p.slug FROM project_mail.projects p JOIN project_mail.pilots b ON b.project=p.slug
   WHERE p.owner_id=actor AND p.enabled AND b.valid_until>clock_timestamp() ORDER BY p.slug LOOP
   PERFORM project_mail.guard(ns,actor,sid);
   total:=total+1;
 END LOOP;
 RETURN total=4;
END $$;
REVOKE ALL ON FUNCTION project_mail.pilot_active(uuid,uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION project_mail.pilot_active(uuid,uuid) TO outpost_control;
