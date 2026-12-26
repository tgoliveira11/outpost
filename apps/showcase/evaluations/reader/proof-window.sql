-- Install with the pending-proof consumer, never on an uncoordinated writer.
CREATE FUNCTION postforge_reader.check_window() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $$
BEGIN
 IF session_user <> 'outpost_showcase_attestor' THEN RAISE EXCEPTION 'Wrong principal'; END IF;
 -- A second connection sees committed tuples only. Return zero inserted rows
 -- for commit checks. No SELECT, EXECUTE or editorial rights are delegated.
 IF left(NEW.etag,7)='commit:' THEN
   IF NEW.etag !~ '^commit:[0-9a-f]{64}$'
   OR NEW.etag <> 'commit:' || encode(sha256(convert_to(postforge_reader.public_payload(),'UTF8')),'hex')
   OR EXISTS (SELECT FROM public.posts WHERE status='published' AND published_at>statement_timestamp())
   OR NOT EXISTS (
     SELECT FROM postforge_reader.catalog WHERE singleton AND binding=NEW.binding
       AND generation=NEW.generation AND writer=NEW.tx
   ) THEN RAISE EXCEPTION 'Unconfirmed generation'; END IF;
   RETURN NULL;
 END IF;
 IF NOT EXISTS (SELECT FROM postforge_reader.catalog WHERE singleton AND binding=NEW.binding)
 OR NOT EXISTS (SELECT FROM pg_locks l JOIN pg_locks x ON x.pid=l.pid
   JOIN pg_stat_activity a ON a.pid=l.pid
   WHERE l.locktype='advisory' AND l.classid=0 AND l.objid=13744683 AND l.objsubid=1
    AND l.granted AND l.mode='ExclusiveLock' AND a.datname=current_database()
    AND a.usename='outpost_showcase_writer' AND x.locktype='transactionid'
    AND x.granted AND x.mode='ExclusiveLock' AND x.transactionid=NEW.tx::xid)
 OR NEW.tx >= pg_current_xact_id() OR pg_current_xact_id()::text::numeric-NEW.tx::text::numeric >= 2147483648
 THEN RAISE EXCEPTION 'No active publication'; END IF;
 IF left(NEW.etag,10)='authorize:' THEN
   IF length(NEW.etag)<=10 OR EXISTS (SELECT FROM postforge_reader.pending_proof WHERE tx=NEW.tx OR generation=NEW.generation)
   THEN RAISE EXCEPTION 'Duplicate authorization'; END IF;
   RETURN NULL;
 END IF;
 -- A later publication can reap abandoned rows. No idle timer or service grant.
 DELETE FROM postforge_reader.pending_proof WHERE issued < clock_timestamp()-interval '30 seconds';
 RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION postforge_reader.check_window() FROM PUBLIC;
CREATE TRIGGER check_window BEFORE INSERT ON postforge_reader.pending_proof
FOR EACH ROW EXECUTE FUNCTION postforge_reader.check_window();
ALTER TABLE postforge_reader.pending_proof ENABLE ALWAYS TRIGGER check_window;
