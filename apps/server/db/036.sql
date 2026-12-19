-- Run once inside an owner transaction after 021. Provision isolated logins separately
-- with membership in exactly one role WITH INHERIT TRUE, SET FALSE.
DO $$
BEGIN
 IF current_database()<>'outpost_server' OR current_user<>'neondb_owner'
    OR to_regprocedure('op.recover_policy()') IS NULL THEN RAISE EXCEPTION 'Invalid migration target'; END IF;
END $$;
CREATE ROLE op_showcase_worker NOLOGIN NOINHERIT;
CREATE ROLE op_showcase_signer NOLOGIN NOINHERIT;
SET LOCAL ROLE op_owner;
CREATE TABLE outpost_leases.showcase (
 msg text PRIMARY KEY, binding text NOT NULL UNIQUE, fence bigint NOT NULL,
 deadline timestamptz NOT NULL, signed_at timestamptz, reserved_at timestamptz,
 closed_at timestamptz, manual boolean NOT NULL
);
REVOKE ALL ON outpost_leases.showcase FROM PUBLIC;
-- Manual authorization survives command retention. Even an uncertain attempt consumes it.
CREATE UNIQUE INDEX showcase_once ON outpost_leases.showcase(manual) WHERE manual AND reserved_at IS NOT NULL;

CREATE FUNCTION outpost_leases.showcase_binding(m op.messages) RETURNS text
LANGUAGE sql STABLE SET search_path=pg_catalog AS $$
 SELECT encode(sha256(convert_to(jsonb_build_array('showcase-dispatch-v1',m.namespace_id,m.id,
   'body',m.generation,m.fence,extract(epoch FROM m.lease_until),m.snapshot->>'keyId',
   encode(sha256(convert_to(m.snapshot::text,'UTF8')),'hex'),m.policy_revision,m.provider,
   m.account,m.sender,m.purpose,m.lane,m.recipient_mac,m.account_mac)::text,'UTF8')),'hex')
$$;
CREATE FUNCTION outpost_leases.showcase_allowed(m op.messages) RETURNS boolean
LANGUAGE sql VOLATILE SET search_path=pg_catalog AS $$
 SELECT m.namespace_id='outpost-showcase' AND m.provider='resend' AND m.account='outpost-showcase'
   AND m.sender='server@mail.tgoliveira11.tech' AND m.purpose='showcase-identity'
   AND m.lane='standard' AND m.generation=1 AND m.template_digest IS NULL
   AND m.due_at<=clock_timestamp() AND m.expires_at>clock_timestamp()
   AND op.is_pq_envelope(m.snapshot)
   AND EXISTS(SELECT FROM op.namespaces n WHERE n.namespace_id=m.namespace_id AND n.environment='production')
   AND NOT op.blocked(m.provider,m.account,m.account_mac)
   AND NOT EXISTS(SELECT FROM op.suppressions s WHERE
     (s.namespace_id,s.purpose,s.recipient_mac)=(m.namespace_id,m.purpose,m.recipient_mac))
   AND NOT EXISTS(SELECT FROM op.attempts a WHERE (a.namespace_id,a.message_id)=(m.namespace_id,m.id))
$$;
CREATE FUNCTION outpost_leases.showcase_claim(p_id text)
RETURNS TABLE(id text,snapshot text,binding text,expires bigint)
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $$
DECLARE m op.messages; is_manual boolean;
BEGIN
 PERFORM set_config('op.namespace_id','outpost-showcase',true);
 SELECT q.* INTO m FROM op.messages q
 JOIN op.commands c ON c.namespace_id=q.namespace_id AND c.message_id=q.id AND c.operation='send'
 WHERE q.namespace_id='outpost-showcase' AND q.state='queued' AND q.fence=0
   AND (p_id IS NULL OR q.id=p_id)
   AND (p_id IS NOT NULL OR c.idempotency_key<>'showcase_validation_v1')
   AND c.expires_at>clock_timestamp() AND outpost_leases.showcase_allowed(q)
 ORDER BY q.due_at,q.id LIMIT 1 FOR UPDATE OF q SKIP LOCKED;
 IF NOT FOUND THEN RETURN; END IF;
 SELECT c.idempotency_key='showcase_validation_v1' INTO STRICT is_manual FROM op.commands c
 WHERE c.namespace_id=m.namespace_id AND c.message_id=m.id AND c.operation='send' FOR SHARE;
 IF is_manual AND EXISTS(SELECT FROM outpost_leases.showcase WHERE manual AND reserved_at IS NOT NULL) THEN RETURN; END IF;
 UPDATE op.messages q SET state='sending', fence=q.fence+1,
   lease_until=date_trunc('milliseconds',least(q.expires_at,clock_timestamp()+interval '85 seconds'))
 WHERE q.namespace_id=m.namespace_id AND q.id=m.id RETURNING q.* INTO STRICT m;
 id:=m.id; snapshot:=m.snapshot::text; binding:=outpost_leases.showcase_binding(m);
 expires:=(extract(epoch FROM m.lease_until)*1000)::bigint;
 INSERT INTO outpost_leases.showcase(msg,binding,fence,deadline,manual)
 VALUES(id,binding,m.fence,m.lease_until,is_manual);
 INSERT INTO op.audit(namespace_id,id,actor,reason,correlation)
 VALUES(m.namespace_id,gen_random_uuid()::text,'op_showcase_worker','showcase claim',m.correlation);
 RETURN NEXT;
END $$;

-- Internal step shared by the two distinct authenticated services. No direct grant.
CREATE FUNCTION outpost_leases.showcase_step(p_id text,p_binding text,p_digest text,p_expires bigint,p_manual boolean,p_sign boolean)
RETURNS boolean LANGUAGE plpgsql SET search_path=pg_catalog AS $$
DECLARE l outpost_leases.showcase; m op.messages;
BEGIN
 PERFORM set_config('op.namespace_id','outpost-showcase',true);
 SELECT * INTO l FROM outpost_leases.showcase WHERE msg=p_id AND binding=p_binding
   AND closed_at IS NULL AND reserved_at IS NULL FOR UPDATE;
 IF NOT FOUND OR (l.signed_at IS NULL)<>p_sign THEN RETURN false; END IF;
 SELECT q.* INTO m FROM op.messages q WHERE q.namespace_id='outpost-showcase' AND q.id=l.msg
   AND q.fence=l.fence AND q.state='sending' AND q.lease_until=l.deadline FOR UPDATE;
 IF NOT FOUND OR l.deadline<=clock_timestamp() OR outpost_leases.showcase_allowed(m) IS NOT TRUE
   OR outpost_leases.showcase_binding(m) IS DISTINCT FROM p_binding THEN RETURN false; END IF;
 IF p_sign THEN
   IF p_digest IS DISTINCT FROM encode(sha256(convert_to(m.snapshot::text,'UTF8')),'hex')
     OR p_expires IS DISTINCT FROM (extract(epoch FROM l.deadline)*1000)::bigint THEN RETURN false; END IF;
   UPDATE outpost_leases.showcase SET signed_at=clock_timestamp() WHERE msg=l.msg AND deadline>clock_timestamp();
 ELSE
   IF p_manual IS DISTINCT FROM l.manual THEN RETURN false; END IF;
   UPDATE outpost_leases.showcase SET reserved_at=clock_timestamp() WHERE msg=l.msg AND deadline>clock_timestamp();
   IF NOT FOUND THEN RETURN false; END IF;
   INSERT INTO op.attempts(namespace_id,message_id,generation,attempt) VALUES(m.namespace_id,m.id,m.generation,1);
 END IF;
 IF NOT FOUND THEN RETURN false; END IF;
 INSERT INTO op.audit(namespace_id,id,actor,reason,correlation)
 VALUES(m.namespace_id,gen_random_uuid()::text,'op_showcase_signer',
 CASE WHEN p_sign THEN 'showcase sign' ELSE 'showcase reserve' END,m.correlation);
 RETURN true;
END $$;
CREATE FUNCTION outpost_leases.showcase_consume(text,text,text,bigint) RETURNS boolean
LANGUAGE sql SECURITY DEFINER SET search_path=pg_catalog AS $$
 SELECT outpost_leases.showcase_step($1,$2,$3,$4,NULL,true)
$$;
CREATE FUNCTION outpost_leases.showcase_reserve(text,text,boolean) RETURNS boolean
LANGUAGE sql SECURITY DEFINER SET search_path=pg_catalog AS $$
 SELECT outpost_leases.showcase_step($1,$2,NULL,NULL,$3,false)
$$;
CREATE FUNCTION outpost_leases.showcase_finish(p_id text,p_binding text,p_receipt uuid) RETURNS boolean
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $$
DECLARE l outpost_leases.showcase; m op.messages;
BEGIN
 PERFORM set_config('op.namespace_id','outpost-showcase',true);
 SELECT * INTO l FROM outpost_leases.showcase WHERE msg=p_id AND binding=p_binding AND closed_at IS NULL FOR UPDATE;
 IF NOT FOUND OR (p_receipt IS NOT NULL AND l.reserved_at IS NULL) THEN RETURN false; END IF;
 SELECT q.* INTO m FROM op.messages q WHERE q.namespace_id='outpost-showcase' AND q.id=l.msg
   AND q.fence=l.fence AND q.state='sending' AND q.lease_until=l.deadline FOR UPDATE;
 IF NOT FOUND OR outpost_leases.showcase_binding(m) IS DISTINCT FROM p_binding THEN RETURN false; END IF;
 UPDATE op.messages SET state=CASE WHEN p_receipt IS NULL THEN 'failed' ELSE 'sent' END,lease_until=NULL
 WHERE namespace_id=m.namespace_id AND id=m.id AND lease_until>clock_timestamp();
 IF NOT FOUND THEN RETURN false; END IF;
 IF p_receipt IS NOT NULL THEN
   INSERT INTO op.receipts(namespace_id,provider,account,receipt_id,message_id,generation)
   VALUES(m.namespace_id,m.provider,m.account,p_receipt::text,m.id,m.generation);
 END IF;
 UPDATE outpost_leases.showcase SET closed_at=clock_timestamp() WHERE msg=l.msg;
 INSERT INTO op.audit(namespace_id,id,actor,reason,correlation)
 VALUES(m.namespace_id,gen_random_uuid()::text,'op_showcase_signer',
 CASE WHEN p_receipt IS NULL THEN 'showcase held' ELSE 'showcase sent' END,m.correlation);
 RETURN true;
END $$;
REVOKE ALL ON FUNCTION outpost_leases.showcase_binding(op.messages),outpost_leases.showcase_allowed(op.messages),
 outpost_leases.showcase_step(text,text,text,bigint,boolean,boolean),outpost_leases.showcase_claim(text),
 outpost_leases.showcase_consume(text,text,text,bigint),outpost_leases.showcase_reserve(text,text,boolean),
 outpost_leases.showcase_finish(text,text,uuid) FROM PUBLIC;
GRANT USAGE ON SCHEMA outpost_leases TO op_showcase_worker,op_showcase_signer;
GRANT EXECUTE ON FUNCTION outpost_leases.showcase_consume(text,text,text,bigint) TO op_showcase_signer;
GRANT EXECUTE ON FUNCTION outpost_leases.showcase_claim(text) TO op_showcase_worker;
GRANT EXECUTE ON FUNCTION outpost_leases.showcase_reserve(text,text,boolean),
 outpost_leases.showcase_finish(text,text,uuid) TO op_showcase_signer;

-- Deploy Server first, then Worker. Pin Worker after both deployment IDs exist.
CREATE TABLE outpost_leases.showcase_release (
  singleton boolean PRIMARY KEY CHECK (singleton),
  server text NOT NULL CHECK (server ~ '^dpl_[a-zA-Z0-9_-]+$'),
  worker text NOT NULL CHECK (worker ~ '^dpl_[a-zA-Z0-9_-]+$')
);
REVOKE ALL ON outpost_leases.showcase_release FROM PUBLIC;
GRANT SELECT ON outpost_leases.showcase_release TO op_showcase_signer;
RESET ROLE;
