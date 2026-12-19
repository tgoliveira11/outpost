-- Apply atomically as database owner. No grants on op to the portal.
DO $target$
BEGIN
  IF current_user <> 'neondb_owner' OR current_database() <> 'outpost_server'
     OR has_schema_privilege('outpost_control','op','USAGE') THEN
    RAISE EXCEPTION 'Unexpected lease migration target';
  END IF;
END
$target$;
--> statement-breakpoint
CREATE SCHEMA outpost_leases AUTHORIZATION op_owner;
--> statement-breakpoint
SET LOCAL ROLE op_owner;
--> statement-breakpoint
REVOKE ALL ON SCHEMA outpost_leases FROM PUBLIC;
--> statement-breakpoint
CREATE TABLE outpost_leases.tickets (
  digest bytea PRIMARY KEY CHECK(octet_length(digest)=32),
  ns text NOT NULL, msg text NOT NULL, generation integer NOT NULL, fence bigint NOT NULL,
  deadline timestamptz NOT NULL CHECK(isfinite(deadline)), consumed_at timestamptz,
  UNIQUE(ns,msg,generation,fence)
);
--> statement-breakpoint
REVOKE ALL ON outpost_leases.tickets FROM PUBLIC,outpost_control,op_worker;
--> statement-breakpoint
-- A service may claim only a due row in its transaction-local namespace.
-- The caller generates a 256-bit secret. Only its digest is stored.
CREATE FUNCTION op.claim_policy(message_id text, ticket_hash bytea) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $issue$
DECLARE
  m op.messages;
BEGIN
  UPDATE op.messages q SET state='sending', fence=q.fence+1,
    lease_until=least(q.expires_at,date_trunc('milliseconds',clock_timestamp())+interval '85 seconds')
    WHERE q.namespace_id=op.scope() AND q.id=message_id AND q.state='queued'
      AND q.due_at<=clock_timestamp() AND q.expires_at>clock_timestamp()
      AND op.is_pq_envelope(q.snapshot)
      AND NOT op.blocked(q.provider,q.account,q.account_mac)
      AND NOT EXISTS(SELECT FROM op.suppressions s WHERE
        (s.namespace_id,s.purpose,s.recipient_mac)=(q.namespace_id,q.purpose,q.recipient_mac))
    RETURNING q.* INTO STRICT m;
  INSERT INTO outpost_leases.tickets(digest,ns,msg,generation,fence,deadline)
    VALUES(ticket_hash,m.namespace_id,m.id,m.generation,m.fence,m.lease_until);
END
$issue$;
--> statement-breakpoint
REVOKE ALL ON FUNCTION op.claim_policy(text,bytea) FROM PUBLIC;
--> statement-breakpoint
GRANT EXECUTE ON FUNCTION op.claim_policy(text,bytea) TO op_worker;
--> statement-breakpoint
CREATE FUNCTION outpost_leases.consume(secret text)
RETURNS TABLE(binding text, expires bigint, key_id text, exercise boolean)
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog
AS $consume$
DECLARE
  previous_scope text := coalesce(op.scope(),'');
  t outpost_leases.tickets;
  m op.messages;
BEGIN
  IF secret IS NULL OR secret COLLATE "C" !~ '^[0-9a-f]{64}$' THEN RETURN; END IF;
  SELECT * INTO t FROM outpost_leases.tickets
   WHERE digest=sha256(decode(secret,'hex')) AND consumed_at IS NULL
     AND deadline>clock_timestamp() FOR UPDATE;
  IF NOT FOUND THEN RETURN; END IF;
  PERFORM set_config('op.namespace_id',t.ns,true);
  SELECT q.* INTO m FROM op.messages q
   JOIN op.namespaces n ON n.namespace_id=q.namespace_id
   WHERE q.namespace_id=t.ns AND q.id=t.msg AND q.state='sending'
     AND n.environment='production' AND q.generation=t.generation AND q.fence=t.fence
     AND q.lease_until=t.deadline AND q.expires_at>=t.deadline AND q.due_at<=clock_timestamp()
     AND op.is_pq_envelope(q.snapshot)
   FOR UPDATE OF q;
  IF NOT FOUND THEN PERFORM set_config('op.namespace_id',previous_scope,true); RETURN; END IF;
  IF op.blocked(m.provider,m.account,m.account_mac)
     OR EXISTS(SELECT FROM op.suppressions s WHERE
       (s.namespace_id,s.purpose,s.recipient_mac)=(t.ns,m.purpose,m.recipient_mac)) THEN PERFORM set_config('op.namespace_id',previous_scope,true); RETURN; END IF;
  UPDATE outpost_leases.tickets SET consumed_at=clock_timestamp()
    WHERE digest=t.digest AND consumed_at IS NULL AND deadline>clock_timestamp();
  IF NOT FOUND THEN PERFORM set_config('op.namespace_id',previous_scope,true); RETURN; END IF;
  expires:=floor(extract(epoch FROM t.deadline)*1000)::bigint;
  key_id:=m.snapshot->>'keyId';
  exercise:=t.ns='outpost-g2-policy' AND m.lane='policy-only' AND m.purpose='service-vault-confirmation';
  binding:=encode(sha256(convert_to(jsonb_build_array('outpost-policy-v1','production',t.ns,t.msg,
    'body',t.generation,t.fence,expires,encode(sha256(convert_to(m.snapshot::text,'UTF8')),'hex'),
    key_id,m.policy_revision,m.provider,m.account,m.sender,m.purpose,m.lane)::text,'UTF8')),'hex');
  PERFORM set_config('op.namespace_id',previous_scope,true);
  RETURN NEXT;
END
$consume$;
--> statement-breakpoint
REVOKE ALL ON FUNCTION outpost_leases.consume(text) FROM PUBLIC;
--> statement-breakpoint
GRANT USAGE ON SCHEMA outpost_leases TO outpost_control;
--> statement-breakpoint
GRANT EXECUTE ON FUNCTION outpost_leases.consume(text) TO outpost_control;
--> statement-breakpoint
RESET ROLE;
