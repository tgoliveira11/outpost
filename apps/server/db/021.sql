-- Apply once in one owner transaction after 020. No credentials or ticket grants.
DO $target$
BEGIN
  IF current_database()<>'outpost_server' OR current_user<>'neondb_owner'
     OR has_table_privilege('op_worker','outpost_leases.tickets','SELECT')
     OR has_schema_privilege('outpost_control','op','USAGE') THEN
    RAISE EXCEPTION 'Unexpected queue recovery permissions';
  END IF;
END
$target$;
--> statement-breakpoint
SET LOCAL ROLE op_owner;
--> statement-breakpoint
CREATE FUNCTION op.recover_policy() RETURNS text
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $recover$
DECLARE
  t outpost_leases.tickets;
  m op.messages;
  result text;
BEGIN
  -- Match the consume lock order. Never infer non-use from an absent ticket.
  SELECT l.* INTO t FROM outpost_leases.tickets l
    JOIN op.messages q ON (q.namespace_id,q.id,q.generation,q.fence,q.lease_until)=
      (l.ns,l.msg,l.generation,l.fence,l.deadline)
    WHERE l.ns=op.scope() AND l.deadline<=clock_timestamp() AND q.state='sending'
      AND q.lane IN ('standard','auth')
    ORDER BY l.deadline,l.msg LIMIT 1 FOR UPDATE OF l SKIP LOCKED;
  IF NOT FOUND THEN RETURN NULL; END IF;
  SELECT q.* INTO m FROM op.messages q
    WHERE q.namespace_id=t.ns AND q.id=t.msg AND q.state='sending'
      AND q.lane IN ('standard','auth') AND q.generation=t.generation AND q.fence=t.fence
      AND q.lease_until=t.deadline AND q.lease_until<=clock_timestamp()
    FOR UPDATE SKIP LOCKED;
  IF NOT FOUND THEN RETURN NULL; END IF;

  IF t.consumed_at IS NOT NULL OR EXISTS (
    SELECT FROM op.attempts a WHERE (a.namespace_id,a.message_id,a.generation)=(t.ns,t.msg,t.generation)
  ) THEN
    result:='held';
  ELSIF m.expires_at<=clock_timestamp() THEN
    result:='expired';
  ELSIF op.blocked(m.provider,m.account,m.account_mac)
     OR EXISTS (SELECT FROM op.suppressions s WHERE
       (s.namespace_id,s.purpose,s.recipient_mac)=(t.ns,m.purpose,m.recipient_mac)) THEN
    result:='suppressed';
  ELSIF (SELECT count(*) FROM outpost_leases.tickets l WHERE
    (l.ns,l.msg,l.generation)=(t.ns,t.msg,t.generation))>=3 THEN
    result:='exhausted';
  ELSE
    result:='requeued';
  END IF;

  UPDATE op.messages SET state=CASE result WHEN 'requeued' THEN 'queued'
    WHEN 'expired' THEN 'expired' WHEN 'suppressed' THEN 'suppressed' ELSE 'failed' END,
    lease_until=NULL,due_at=clock_timestamp()
    WHERE namespace_id=t.ns AND id=t.msg AND generation=t.generation AND fence=t.fence
      AND state='sending' AND lease_until=t.deadline;
  IF NOT FOUND THEN RAISE EXCEPTION 'Lost lease'; END IF;
  INSERT INTO op.audit(namespace_id,id,actor,reason,correlation)
    VALUES(t.ns,gen_random_uuid()::text,'op_worker','queue recovery '||result,m.correlation);
  RETURN result;
END
$recover$;
--> statement-breakpoint
REVOKE ALL ON FUNCTION op.recover_policy() FROM PUBLIC;
--> statement-breakpoint
GRANT EXECUTE ON FUNCTION op.recover_policy() TO op_worker;
--> statement-breakpoint
RESET ROLE;
