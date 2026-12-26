-- Disposable PostgreSQL only. Run after guards.sql, before any lab writes.
BEGIN;
DO $$
BEGIN
 IF current_database() <> 'outpost_showcase' OR inet_server_addr() IS NOT NULL
 OR current_setting('outpost.lab', true) IS DISTINCT FROM 'synthetic-only'
 THEN RAISE EXCEPTION 'Local rehearsal required'; END IF;
END $$;
ALTER ROLE outpost_showcase_attestor LOGIN;
CREATE FUNCTION postforge_reader.verify_pending() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $$
BEGIN
 IF session_user <> 'outpost_showcase_writer' OR NEW.writer IS DISTINCT FROM pg_current_xact_id()
 OR NEW.binding IS DISTINCT FROM OLD.binding OR NEW.generation IS NOT DISTINCT FROM OLD.generation
 OR NOT EXISTS (SELECT FROM pg_locks WHERE pid=pg_backend_pid() AND locktype='advisory'
 AND classid=0 AND objid=13744683 AND objsubid=1 AND granted AND mode='ExclusiveLock')
 THEN RAISE EXCEPTION 'Invalid publication transaction'; END IF;
 DELETE FROM postforge_reader.pending_proof WHERE tx=pg_current_xact_id()
 AND binding=NEW.binding AND generation=NEW.generation
 AND issued >= clock_timestamp()-interval '30 seconds';
 IF NOT FOUND THEN RAISE EXCEPTION 'Pending proof required'; END IF;
 RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION postforge_reader.verify_pending() FROM PUBLIC;
CREATE TRIGGER verify_pending BEFORE UPDATE ON postforge_reader.catalog
FOR EACH ROW EXECUTE FUNCTION postforge_reader.verify_pending();
ALTER TABLE postforge_reader.catalog ENABLE ALWAYS TRIGGER verify_pending;
COMMIT;
