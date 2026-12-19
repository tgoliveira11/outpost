-- Run once as owner in a transaction after 021. No dispatch or opening grants.
DO $target$
BEGIN
  IF current_database()<>'outpost_server' OR current_user<>'neondb_owner'
     OR NOT EXISTS (SELECT FROM pg_catalog.pg_proc p JOIN pg_catalog.pg_namespace n ON n.oid=p.pronamespace
                    WHERE n.nspname='op' AND p.proname='recover_policy' AND p.pronargs=0) THEN
    RAISE EXCEPTION 'Unexpected queue target';
  END IF;
END
$target$;
--> statement-breakpoint
SET LOCAL ROLE op_owner;
--> statement-breakpoint
ALTER TABLE op.messages
  ADD COLUMN terminal_at timestamptz,
  ADD COLUMN hold_owner uuid,
  ADD COLUMN review_at timestamptz,
  ADD COLUMN erase_requested boolean NOT NULL DEFAULT false,
  ADD COLUMN erased_at timestamptz,
  ADD CONSTRAINT hold_review CHECK ((hold_owner IS NULL)=(review_at IS NULL) AND isfinite(review_at));
--> statement-breakpoint
-- A failed state alone does not establish that no provider effect occurred.
CREATE FUNCTION op.unresolved(target text) RETURNS boolean
LANGUAGE sql SECURITY DEFINER SET search_path=pg_catalog AS $pending$
  SELECT EXISTS (
    SELECT FROM op.messages m
    WHERE m.namespace_id=op.scope() AND m.id=target AND m.state='failed'
      AND (EXISTS (SELECT FROM outpost_leases.tickets t
             WHERE (t.ns,t.msg,t.generation)=(m.namespace_id,m.id,m.generation) AND t.consumed_at IS NOT NULL)
        OR EXISTS (SELECT FROM op.attempts a
             WHERE (a.namespace_id,a.message_id,a.generation)=(m.namespace_id,m.id,m.generation)))
  )
$pending$;
--> statement-breakpoint
REVOKE ALL ON FUNCTION op.unresolved(text) FROM PUBLIC;
--> statement-breakpoint
GRANT EXECUTE ON FUNCTION op.unresolved(text) TO op_retention;
--> statement-breakpoint
-- The owner may record a reviewed erasure decision or legal hold under the
-- message lock. A hold cannot expire automatically. New writes cannot set one.
CREATE FUNCTION op.guard_lifetime() RETURNS trigger
LANGUAGE plpgsql SECURITY INVOKER SET search_path=pg_catalog AS $guard$
BEGIN
  IF TG_OP='INSERT' THEN
    IF NEW.hold_owner IS NOT NULL OR NEW.erase_requested OR NEW.erased_at IS NOT NULL
       OR NEW.terminal_at IS NOT NULL THEN RAISE EXCEPTION 'Invalid retention metadata'; END IF;
  ELSE
    IF NEW.state='queued' AND OLD.state='failed' AND
      (OLD.erased_at IS NOT NULL OR OLD.erase_requested OR OLD.hold_owner IS NOT NULL) THEN
      RAISE EXCEPTION 'Replay blocked';
    END IF;
    IF NEW.state='sending' AND OLD.state='queued' AND
       (OLD.hold_owner IS NOT NULL OR OLD.erase_requested OR OLD.erased_at IS NOT NULL) THEN
      RAISE EXCEPTION 'Reservation blocked';
    END IF;
    IF NEW.snapshot IS DISTINCT FROM OLD.snapshot THEN
      IF OLD.namespace_id IS DISTINCT FROM op.scope() OR op.unresolved(OLD.id) OR OLD.hold_owner IS NOT NULL OR OLD.erased_at IS NOT NULL OR OLD.state IN ('queued','sending')
         OR OLD.terminal_at IS NULL OR OLD.lease_until IS NOT NULL
         OR NOT (OLD.erase_requested OR OLD.lane='auth' OR OLD.expires_at<=clock_timestamp()
                 OR OLD.terminal_at<=clock_timestamp()-interval '168 hours') THEN
        RAISE EXCEPTION 'Retention blocked';
      END IF;
      NEW.erased_at:=clock_timestamp();
    END IF;
    IF OLD.state='failed' AND NEW.state='queued' THEN NEW.terminal_at:=NULL; END IF;
  END IF;
  IF NEW.state IN ('sent','failed','expired','suppressed','delivered','bounced','complained') THEN
    NEW.terminal_at:=coalesce(NEW.terminal_at,clock_timestamp());
  END IF;
  RETURN NEW;
END
$guard$;
--> statement-breakpoint
REVOKE ALL ON FUNCTION op.guard_lifetime() FROM PUBLIC;
--> statement-breakpoint
CREATE TRIGGER guard_lifetime BEFORE INSERT OR UPDATE ON op.messages
FOR EACH ROW EXECUTE FUNCTION op.guard_lifetime();
--> statement-breakpoint
-- A consumed ticket or a possible provider effect must not become replayable
-- merely because the public state is failed. No ticket visibility for callers.
CREATE FUNCTION op.guard_uncertainty() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $guard$
BEGIN
  IF OLD.namespace_id IS DISTINCT FROM op.scope() THEN RAISE EXCEPTION 'Missing scope'; END IF;
  IF OLD.state='failed' AND NEW.state='queued' AND (
    EXISTS (SELECT FROM outpost_leases.tickets WHERE ns=OLD.namespace_id AND msg=OLD.id
      AND generation=OLD.generation AND consumed_at IS NOT NULL)
    OR EXISTS (SELECT FROM op.attempts WHERE namespace_id=OLD.namespace_id AND message_id=OLD.id
      AND generation=OLD.generation)) THEN RAISE EXCEPTION 'Unresolved outcome'; END IF;
  RETURN NEW;
END
$guard$;
--> statement-breakpoint
REVOKE ALL ON FUNCTION op.guard_uncertainty() FROM PUBLIC;
--> statement-breakpoint
CREATE TRIGGER guard_uncertainty BEFORE UPDATE OF state ON op.messages
FOR EACH ROW WHEN (OLD.state='failed' AND NEW.state='queued') EXECUTE FUNCTION op.guard_uncertainty();
--> statement-breakpoint
CREATE INDEX messages_retention ON op.messages(namespace_id,terminal_at,id)
  WHERE terminal_at IS NOT NULL AND erased_at IS NULL;
--> statement-breakpoint
GRANT SELECT (lane,terminal_at,hold_owner,erase_requested,erased_at,lease_until)
  ON op.messages TO op_retention;
--> statement-breakpoint
-- Limit erasure to a single tenant and a deterministic, locked batch.
CREATE FUNCTION op.erase_batch(batch_size integer, target text DEFAULT NULL) RETURNS integer
LANGUAGE plpgsql SECURITY INVOKER SET search_path=pg_catalog AS $erase$
DECLARE
  affected integer;
BEGIN
  IF batch_size IS NULL OR batch_size NOT BETWEEN 1 AND 100 OR op.scope() IS NULL THEN
    RAISE EXCEPTION 'Invalid retention batch';
  END IF;
  WITH batch AS (
    SELECT namespace_id,id FROM op.messages
      WHERE namespace_id=op.scope() AND (target IS NULL OR id=target)
        AND state NOT IN ('queued','sending') AND lease_until IS NULL AND hold_owner IS NULL
        AND terminal_at IS NOT NULL AND erased_at IS NULL AND NOT op.unresolved(id)
        AND (state<>'sent' OR expires_at<=statement_timestamp())
        AND (erase_requested OR lane='auth' OR expires_at<=statement_timestamp()
             OR terminal_at<=statement_timestamp()-interval '168 hours')
      ORDER BY terminal_at,id LIMIT batch_size FOR UPDATE SKIP LOCKED
  )
  UPDATE op.messages m SET snapshot='{"redacted":true}'::jsonb
    FROM batch b WHERE (m.namespace_id,m.id)=(b.namespace_id,b.id);
  GET DIAGNOSTICS affected = ROW_COUNT;
  IF affected>0 THEN
    INSERT INTO op.audit(namespace_id,id,actor,reason,correlation)
      VALUES(op.scope(),gen_random_uuid()::text,'op_retention','erased:'||affected,gen_random_uuid()::text);
  END IF;
  RETURN affected;
END
$erase$;
--> statement-breakpoint
REVOKE ALL ON FUNCTION op.erase_batch(integer,text) FROM PUBLIC;
--> statement-breakpoint
GRANT EXECUTE ON FUNCTION op.erase_batch(integer,text) TO op_retention;
--> statement-breakpoint
RESET ROLE;
