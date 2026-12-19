-- Apply as one owner transaction after 025. No default routes, tenants or limits.
DO $target$
BEGIN
  IF current_database()<>'outpost_server' OR current_user<>'neondb_owner'
    OR to_regprocedure('op.recover_policy()') IS NULL THEN
    RAISE EXCEPTION 'Unexpected routing target';
  END IF;
END
$target$;
--> statement-breakpoint
SET LOCAL ROLE op_owner;
--> statement-breakpoint
ALTER TABLE op.messages ADD COLUMN destination_domain_mac text
  CHECK (destination_domain_mac ~ '^[a-f0-9]{64}$');
--> statement-breakpoint
CREATE TABLE op.routes (
  namespace_id text NOT NULL, provider text NOT NULL, account text NOT NULL,
  sender text NOT NULL, purpose text NOT NULL, revision text NOT NULL,
  lane text NOT NULL CHECK (lane IN ('standard','auth')),
  enabled boolean NOT NULL DEFAULT false,
  PRIMARY KEY(namespace_id,revision),
  FOREIGN KEY(namespace_id,provider,account) REFERENCES op.bindings
);
--> statement-breakpoint
ALTER TABLE op.routes ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE op.routes FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE POLICY scoped ON op.routes USING(namespace_id=op.scope()) WITH CHECK(namespace_id=op.scope());
--> statement-breakpoint
-- The hierarchy is encoded with JSON arrays so delimiters cannot alias other accounts.
CREATE TABLE op.rate_buckets (
  kind text NOT NULL CHECK(kind IN ('admission','tenant','account','domain')),
  key_parts jsonb NOT NULL CHECK(jsonb_typeof(key_parts)='array'),
  capacity integer NOT NULL CHECK(capacity>0),
  rate_per_second numeric(15,6) NOT NULL CHECK(rate_per_second>0 AND rate_per_second<'Infinity'),
  reserved_auth integer NOT NULL DEFAULT 0 CHECK(reserved_auth>=0 AND reserved_auth<capacity),
  tokens numeric NOT NULL CHECK(tokens>=0 AND tokens<=capacity),
  updated_at timestamptz NOT NULL DEFAULT clock_timestamp() CHECK(isfinite(updated_at)),
  debits bigint NOT NULL DEFAULT 0 CHECK(debits>=0),
  PRIMARY KEY(kind,key_parts)
);
--> statement-breakpoint
CREATE TABLE op.dispatch_slots (
  namespace_id text NOT NULL, message_id text NOT NULL, tenant_id text NOT NULL,
  deadline timestamptz NOT NULL CHECK(isfinite(deadline)),
  PRIMARY KEY(namespace_id,message_id),
  FOREIGN KEY(namespace_id,message_id) REFERENCES op.messages
);
--> statement-breakpoint
CREATE INDEX slots_tenant ON op.dispatch_slots(tenant_id,deadline);
--> statement-breakpoint
REVOKE ALL ON op.routes,op.rate_buckets,op.dispatch_slots FROM PUBLIC,op_api,op_worker,op_admin,outpost_control;
--> statement-breakpoint
CREATE FUNCTION op.take_token(k text, parts jsonb, priority boolean) RETURNS void
LANGUAGE plpgsql SECURITY INVOKER SET search_path=pg_catalog AS $take$
DECLARE
  bucket op.rate_buckets;
  observed timestamptz;
  balance numeric;
BEGIN
  SELECT * INTO bucket FROM op.rate_buckets WHERE kind=k AND key_parts=parts FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Budget unavailable' USING ERRCODE='PZ503'; END IF;
  observed:=greatest(clock_timestamp(),bucket.updated_at);
  balance:=least(bucket.capacity,bucket.tokens+bucket.rate_per_second*
    extract(epoch FROM observed-bucket.updated_at));
  IF balance < 1 + (CASE WHEN priority THEN 0 ELSE bucket.reserved_auth END) THEN
    RAISE EXCEPTION 'Limited' USING ERRCODE='PZ429';
  END IF;
  UPDATE op.rate_buckets SET tokens=balance-1, updated_at=observed, debits=debits+1
   WHERE kind=k AND key_parts=parts;
END
$take$;
--> statement-breakpoint
REVOKE ALL ON FUNCTION op.take_token(text,jsonb,boolean) FROM PUBLIC;
--> statement-breakpoint
CREATE FUNCTION op.pin_and_meter() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $meter$
DECLARE
  tenant text;
  assigned text;
  admission boolean:=TG_OP='INSERT';
  dispatch boolean:=false;
BEGIN
  IF NEW.namespace_id IS DISTINCT FROM op.scope() THEN
    RAISE EXCEPTION 'Scope denied' USING ERRCODE='42501';
  END IF;
  IF TG_OP='UPDATE' THEN
    IF (NEW.namespace_id,NEW.id,NEW.provider,NEW.account,NEW.sender,NEW.purpose,
        NEW.policy_revision,NEW.lane,NEW.destination_domain_mac)
       IS DISTINCT FROM (OLD.namespace_id,OLD.id,OLD.provider,OLD.account,OLD.sender,OLD.purpose,
        OLD.policy_revision,OLD.lane,OLD.destination_domain_mac) THEN
      RAISE EXCEPTION 'Pinned route' USING ERRCODE='42501';
    END IF;
    IF OLD.state='sending' AND NEW.state<>'sending' THEN
      DELETE FROM op.dispatch_slots WHERE namespace_id=OLD.namespace_id AND message_id=OLD.id;
    END IF;
    admission:=OLD.state='failed' AND NEW.state='queued';
    dispatch:=OLD.state='queued' AND NEW.state='sending';
    IF NOT admission AND NOT dispatch THEN RETURN NEW; END IF;
  ELSIF NEW.state<>'queued' THEN
    RAISE EXCEPTION 'Admission denied' USING ERRCODE='42501';
  END IF;

  SELECT r.lane,n.tenant_id INTO assigned,tenant FROM op.routes r
    JOIN op.namespaces n ON n.namespace_id=r.namespace_id
    WHERE r.namespace_id=NEW.namespace_id AND r.revision=NEW.policy_revision
      AND r.sender=NEW.sender AND r.provider=NEW.provider AND r.account=NEW.account
      AND r.purpose=NEW.purpose AND r.enabled FOR SHARE OF r,n;
  IF NOT FOUND OR NEW.destination_domain_mac IS NULL OR
      (TG_OP='UPDATE' AND NEW.lane<>assigned) THEN
    RAISE EXCEPTION 'Route unavailable' USING ERRCODE='PZ503';
  END IF;
  NEW.lane:=assigned;
  IF admission THEN
    PERFORM op.take_token('admission',jsonb_build_array(NEW.namespace_id),assigned='auth');
  ELSE
    -- Tenant row also serializes the concurrency check across replicas.
    PERFORM op.take_token('tenant',jsonb_build_array(tenant),assigned='auth');
    IF (SELECT count(*) FROM op.dispatch_slots WHERE tenant_id=tenant AND deadline>clock_timestamp())>=2 THEN
      RAISE EXCEPTION 'Limited' USING ERRCODE='PZ429';
    END IF;
    PERFORM op.take_token('account',jsonb_build_array(NEW.provider,NEW.account),assigned='auth');
    PERFORM op.take_token('domain',jsonb_build_array(NEW.provider,NEW.account,NEW.destination_domain_mac),assigned='auth');
    INSERT INTO op.dispatch_slots VALUES(NEW.namespace_id,NEW.id,tenant,NEW.lease_until);
  END IF;
  RETURN NEW;
END
$meter$;
--> statement-breakpoint
REVOKE ALL ON FUNCTION op.pin_and_meter() FROM PUBLIC;
--> statement-breakpoint
CREATE TRIGGER pin_and_meter BEFORE INSERT OR UPDATE OF state,namespace_id,id,provider,account,
  sender,purpose,policy_revision,lane,destination_domain_mac ON op.messages
  FOR EACH ROW EXECUTE FUNCTION op.pin_and_meter();
--> statement-breakpoint
-- Unit-cost messages use one quantum per namespace per turn, shared by replicas.
CREATE TABLE op.turn_cursor (
  singleton boolean PRIMARY KEY CHECK(singleton),
  prefer_auth boolean NOT NULL DEFAULT true, last_auth text, last_standard text
);
--> statement-breakpoint
REVOKE ALL ON op.turn_cursor FROM PUBLIC,op_api,op_worker,op_scheduler,outpost_control;
--> statement-breakpoint
INSERT INTO op.turn_cursor(singleton) VALUES(true);
--> statement-breakpoint
CREATE FUNCTION op.next_turn(allowed text[])
RETURNS TABLE(ns text,preferred text)
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $turn$
DECLARE
  cursor_row op.turn_cursor;
BEGIN
  IF allowed IS NULL OR cardinality(allowed) NOT BETWEEN 1 AND 25 THEN
    RAISE EXCEPTION 'Invalid scheduler partition';
  END IF;
  SELECT * INTO STRICT cursor_row FROM op.turn_cursor WHERE singleton FOR UPDATE;
  WITH candidates AS (
    SELECT DISTINCT m.namespace_id,m.lane FROM op.messages m
     WHERE m.namespace_id=ANY(allowed) AND m.lane IN ('auth','standard')
       AND ((m.state='queued' AND m.due_at<=statement_timestamp()
         AND m.hold_owner IS NULL AND NOT m.erase_requested AND m.erased_at IS NULL)
         OR (m.state='sending' AND m.lease_until<=statement_timestamp()))
  )
  SELECT c.namespace_id,c.lane INTO ns,preferred FROM candidates c
    ORDER BY ((c.lane='auth')=cursor_row.prefer_auth) DESC,
      (c.namespace_id>coalesce(CASE WHEN c.lane='auth' THEN cursor_row.last_auth
          ELSE cursor_row.last_standard END,'')) DESC, c.namespace_id
    LIMIT 1;
  IF NOT FOUND THEN RETURN; END IF;
  UPDATE op.turn_cursor SET prefer_auth=preferred<>'auth',
      last_auth=CASE WHEN preferred='auth' THEN ns ELSE last_auth END,
      last_standard=CASE WHEN preferred='standard' THEN ns ELSE last_standard END
    WHERE singleton;
  RETURN NEXT;
END
$turn$;
--> statement-breakpoint
REVOKE ALL ON FUNCTION op.next_turn(text[]) FROM PUBLIC;
--> statement-breakpoint
GRANT EXECUTE ON FUNCTION op.next_turn(text[]) TO op_scheduler;
--> statement-breakpoint
RESET ROLE;
