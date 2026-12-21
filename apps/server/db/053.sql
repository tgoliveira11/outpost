-- Run this migration atomically. Admission must own watch:<mid> before
-- publishing the guard and hold it until commit or rollback.
DO $$ BEGIN
 IF current_database()<>'outpost_server' OR current_user<>'neondb_owner'
    OR to_regprocedure('project_mail.claim()') IS NULL
 THEN RAISE EXCEPTION 'Wrong target'; END IF;
END $$;
CREATE FUNCTION project_mail.guard_state(mid text) RETURNS text
 LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path=pg_catalog AS $$
BEGIN
 IF current_setting('transaction_isolation') <> 'read committed' OR mid IS NULL
    OR NOT pg_try_advisory_xact_lock(hashtextextended('watch:'||mid,0)) THEN
  RETURN 'busy';
 END IF;
 -- A separate statement in a volatile function refreshes the snapshot after
 -- lock acquisition. A statement-start snapshot could miss a concurrent commit.
 IF EXISTS (SELECT FROM op.project_messages WHERE id=mid
            AND state IN ('queued','leased','signed','attempted')) THEN
  RETURN 'pending';
 END IF;
 RETURN 'done';
END $$;
REVOKE ALL ON FUNCTION project_mail.guard_state(text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION project_mail.guard_state(text) TO op_api;
