-- Optional wake acceleration. Apply once in one owner transaction after 028.
DO $target$
BEGIN
  IF current_database()<>'outpost_server' OR current_user<>'neondb_owner'
     OR to_regprocedure('op.next_turn(text[])') IS NULL THEN
    RAISE EXCEPTION 'Unexpected wake target';
  END IF;
END
$target$;
--> statement-breakpoint
SET LOCAL ROLE op_owner;
--> statement-breakpoint
ALTER TABLE op.signals ADD COLUMN claim_id uuid;
--> statement-breakpoint
CREATE INDEX signals_due ON op.signals(namespace_id,due_at,message_id)
  WHERE published_at IS NULL;
--> statement-breakpoint
GRANT UPDATE (claim_id) ON op.signals TO op_worker;
--> statement-breakpoint
REVOKE INSERT ON op.signals FROM op_api;
--> statement-breakpoint
CREATE FUNCTION op.sync_signal() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $wake$
BEGIN
  IF TG_OP='UPDATE' AND OLD.state='queued' THEN
    DELETE FROM op.signals WHERE namespace_id=OLD.namespace_id
      AND message_id=OLD.id AND generation=OLD.generation;
  END IF;
  IF NEW.state='queued' AND NEW.lane IN ('auth','standard') THEN
    INSERT INTO op.signals(namespace_id,message_id,generation,due_at)
      VALUES(NEW.namespace_id,NEW.id,NEW.generation,NEW.due_at)
      ON CONFLICT(namespace_id,message_id,generation) DO UPDATE
      SET due_at=excluded.due_at,claim_id=NULL,claimed_at=NULL,published_at=NULL;
  END IF;
  RETURN NULL;
END
$wake$;
--> statement-breakpoint
REVOKE ALL ON FUNCTION op.sync_signal() FROM PUBLIC;
--> statement-breakpoint
CREATE TRIGGER sync_signal AFTER INSERT OR UPDATE OF state,generation,due_at ON op.messages
  FOR EACH ROW EXECUTE FUNCTION op.sync_signal();
--> statement-breakpoint
RESET ROLE;
