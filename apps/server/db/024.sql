-- After 023. Scope every branch, retain unresolved work and never remove a
-- command key. A late retry of an expired command must remain a conflict.
DO $target$
BEGIN
  IF current_database()<>'outpost_server' OR current_user<>'neondb_owner' THEN
    RAISE EXCEPTION 'Unexpected history retention target';
  END IF;
END
$target$;
--> statement-breakpoint
SET LOCAL ROLE op_owner;
--> statement-breakpoint
ALTER TABLE op.events ADD COLUMN recorded_at timestamptz NOT NULL DEFAULT statement_timestamp();
--> statement-breakpoint
ALTER TABLE op.inbox ADD COLUMN hold_owner uuid, ADD COLUMN review_at timestamptz,
  ADD CONSTRAINT inbox_hold_review CHECK ((hold_owner IS NULL)=(review_at IS NULL) AND isfinite(review_at));
--> statement-breakpoint
ALTER TABLE op.audit ADD COLUMN hold_owner uuid, ADD COLUMN review_at timestamptz,
  ADD CONSTRAINT audit_hold_review CHECK ((hold_owner IS NULL)=(review_at IS NULL) AND isfinite(review_at));
--> statement-breakpoint
CREATE POLICY scoped_history ON op.events FOR SELECT TO op_owner USING (namespace_id=op.scope());
--> statement-breakpoint
CREATE POLICY scoped_history_remove ON op.events FOR DELETE TO op_owner USING (namespace_id=op.scope());
--> statement-breakpoint
CREATE POLICY scoped_history_lock ON op.events FOR UPDATE TO op_owner USING (namespace_id=op.scope()) WITH CHECK(false);
--> statement-breakpoint
CREATE POLICY scoped_history ON op.inbox FOR SELECT TO op_owner USING (namespace_id=op.scope());
--> statement-breakpoint
CREATE POLICY scoped_history_remove ON op.inbox FOR DELETE TO op_owner USING (namespace_id=op.scope());
--> statement-breakpoint
CREATE POLICY scoped_history_lock ON op.inbox FOR UPDATE TO op_owner USING (namespace_id=op.scope()) WITH CHECK(namespace_id=op.scope());
--> statement-breakpoint
CREATE FUNCTION op.purge_history(batch_size integer)
RETURNS TABLE(commands integer,events integer,inbox integer,audit integer)
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $purge$
DECLARE
  scope_id text:=op.scope();
BEGIN
  IF scope_id IS NULL OR batch_size IS NULL OR batch_size NOT BETWEEN 1 AND 100 THEN
    RAISE EXCEPTION 'Invalid history batch';
  END IF;
  WITH batch AS (
    SELECT c.namespace_id,c.idempotency_key FROM op.commands c JOIN op.messages m
      ON (c.namespace_id,c.message_id)=(m.namespace_id,m.id)
    WHERE c.namespace_id=scope_id AND c.expires_at<=statement_timestamp() AND c.request_mac<>''
      AND m.erased_at IS NOT NULL AND m.hold_owner IS NULL AND m.lease_until IS NULL
      AND m.terminal_at<=statement_timestamp()-interval '720 hours'
      AND NOT EXISTS (SELECT FROM op.attempts a WHERE a.namespace_id=scope_id AND a.message_id=m.id)
      AND NOT EXISTS (SELECT FROM outpost_leases.tickets t WHERE t.ns=scope_id AND t.msg=m.id AND t.consumed_at IS NOT NULL)
    ORDER BY c.expires_at,c.idempotency_key LIMIT batch_size FOR UPDATE OF c,m SKIP LOCKED
  )
  UPDATE op.commands c SET request_mac='',key_version='' FROM batch b
    WHERE (c.namespace_id,c.idempotency_key)=(b.namespace_id,b.idempotency_key);
  GET DIAGNOSTICS commands=ROW_COUNT;

  WITH batch AS (
    SELECT e.provider,e.account,e.event_id FROM op.events e JOIN op.messages m
      ON (m.namespace_id,m.id)=(e.namespace_id,e.message_id)
    WHERE e.namespace_id=scope_id AND e.disposition<>'pending' AND NOT e.conflicted
      AND m.hold_owner IS NULL AND m.erased_at IS NOT NULL AND m.lease_until IS NULL
      AND NOT op.unresolved(m.id) AND e.recorded_at<=statement_timestamp()-interval '720 hours'
    ORDER BY e.recorded_at,e.provider,e.account,e.event_id LIMIT batch_size FOR UPDATE OF e,m SKIP LOCKED
  )
  DELETE FROM op.events e USING batch b WHERE e.namespace_id=scope_id
    AND (e.provider,e.account,e.event_id)=(b.provider,b.account,b.event_id);
  GET DIAGNOSTICS events=ROW_COUNT;

  WITH batch AS (
    SELECT id FROM op.inbox WHERE namespace_id=scope_id AND hold_owner IS NULL
      AND expires_at<=statement_timestamp()
    ORDER BY expires_at,id LIMIT batch_size FOR UPDATE SKIP LOCKED
  )
  DELETE FROM op.inbox i USING batch b WHERE i.namespace_id=scope_id AND i.id=b.id;
  GET DIAGNOSTICS inbox=ROW_COUNT;

  WITH batch AS (
    SELECT a.id FROM op.audit a WHERE a.namespace_id=scope_id AND a.hold_owner IS NULL
      AND a.created_at<=statement_timestamp()-interval '4320 hours'
      AND NOT EXISTS (SELECT FROM op.messages m WHERE m.namespace_id=scope_id AND
        (m.hold_owner IS NOT NULL OR m.lease_until IS NOT NULL OR m.terminal_at IS NULL OR op.unresolved(m.id)))
    ORDER BY a.created_at,a.id LIMIT batch_size FOR UPDATE OF a SKIP LOCKED
  )
  DELETE FROM op.audit a USING batch b WHERE a.namespace_id=scope_id AND a.id=b.id;
  GET DIAGNOSTICS audit=ROW_COUNT;
  IF commands+events+inbox+audit>0 THEN
    INSERT INTO op.audit(namespace_id,id,actor,reason,correlation)
      VALUES(scope_id,gen_random_uuid()::text,'op_retention',
        format('history:%s:%s:%s:%s',commands,events,inbox,audit),gen_random_uuid()::text);
  END IF;
  RETURN NEXT;
END
$purge$;
--> statement-breakpoint
REVOKE ALL ON FUNCTION op.purge_history(integer) FROM PUBLIC;
--> statement-breakpoint
GRANT EXECUTE ON FUNCTION op.purge_history(integer) TO op_retention;
--> statement-breakpoint
RESET ROLE;
