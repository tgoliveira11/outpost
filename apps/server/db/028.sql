-- One owner transaction after 027. No runtime membership, seed content or active deployments.
DO $target$
BEGIN
  IF current_database()<>'outpost_server' OR current_user<>'neondb_owner'
     OR to_regprocedure('op.operations_snapshot()') IS NULL
     OR to_regclass('op.templates') IS NULL THEN
    RAISE EXCEPTION 'Unexpected registry target';
  END IF;
END
$target$;
--> statement-breakpoint
CREATE ROLE op_template_ci NOLOGIN NOINHERIT NOBYPASSRLS;
--> statement-breakpoint
SET LOCAL ROLE op_owner;
--> statement-breakpoint
GRANT USAGE ON SCHEMA op TO op_template_ci;
--> statement-breakpoint
REVOKE SELECT ON op.templates FROM op_api,op_admin;
--> statement-breakpoint
-- Existing skeleton coordinates without content require explicit reconciliation.
ALTER TABLE op.templates
  ALTER COLUMN version TYPE integer USING version::integer,
  ALTER COLUMN namespace_id SET NOT NULL,
  ADD COLUMN manifest jsonb NOT NULL,
  ADD COLUMN publisher text NOT NULL,
  ADD COLUMN received_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  ADD COLUMN verified boolean NOT NULL,
  ADD COLUMN attestation text NOT NULL CHECK (length(attestation) BETWEEN 1 AND 512),
  ADD CONSTRAINT variant_digest UNIQUE(namespace_id,digest),
  ADD CHECK (digest ~ '^[a-f0-9]{64}$' AND version>0 AND id ~ '^[a-z][a-z0-9_-]{0,63}$'
    AND locale ~ '^[a-z]{2}(-[A-Z]{2})?$');
--> statement-breakpoint
CREATE TABLE op.template_releases (
  namespace_id text REFERENCES op.namespaces, id text, version integer,
  locales text[] NOT NULL, verified boolean NOT NULL,
  lifecycle text NOT NULL DEFAULT 'active' CHECK(lifecycle IN ('active','deprecated','quarantined')),
  promoted boolean NOT NULL DEFAULT false,
  PRIMARY KEY(namespace_id,id,version)
);
--> statement-breakpoint
CREATE TABLE op.template_locks (
  namespace_id text, id text, revision uuid DEFAULT gen_random_uuid(),
  version integer NOT NULL, previous uuid, actor text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  PRIMARY KEY(namespace_id,id,revision),
  UNIQUE NULLS NOT DISTINCT(namespace_id,id,previous),
  FOREIGN KEY(namespace_id,id,previous) REFERENCES op.template_locks(namespace_id,id,revision),
  FOREIGN KEY(namespace_id,id,version) REFERENCES op.template_releases
);
--> statement-breakpoint
ALTER TABLE op.templates ADD FOREIGN KEY(namespace_id,id,version) REFERENCES op.template_releases;
--> statement-breakpoint
DO $scope$
DECLARE rel text;
BEGIN
  FOREACH rel IN ARRAY ARRAY['template_releases','template_locks'] LOOP
    EXECUTE format('ALTER TABLE op.%I ENABLE ROW LEVEL SECURITY',rel);
    EXECUTE format('ALTER TABLE op.%I FORCE ROW LEVEL SECURITY',rel);
    EXECUTE format('CREATE POLICY scoped ON op.%I USING(namespace_id=op.scope()) WITH CHECK(namespace_id=op.scope())',rel);
  END LOOP;
END
$scope$;
--> statement-breakpoint
CREATE FUNCTION op.immutable_variant() RETURNS trigger LANGUAGE plpgsql AS $immutable$
BEGIN
  RAISE EXCEPTION 'Immutable registry record';
END
$immutable$;
--> statement-breakpoint
REVOKE ALL ON FUNCTION op.immutable_variant() FROM PUBLIC;
--> statement-breakpoint
CREATE TRIGGER immutable_variant BEFORE UPDATE OR DELETE ON op.templates
FOR EACH ROW EXECUTE FUNCTION op.immutable_variant();
--> statement-breakpoint
CREATE TRIGGER immutable_lock BEFORE UPDATE OR DELETE ON op.template_locks
FOR EACH ROW EXECUTE FUNCTION op.immutable_variant();
--> statement-breakpoint
CREATE FUNCTION op.store_variant(m jsonb, required text[], evidence text, trusted boolean)
RETURNS boolean LANGUAGE plpgsql SET search_path=pg_catalog AS $store$
DECLARE
  n text:=op.scope(); k text:=m->>'id'; v integer:=(m->>'version')::integer;
  l text:=m->>'locale'; d text:=m->>'digest'; who text:=nullif(current_setting('op.actor',true),'');
  old op.templates; family op.template_releases; list text[];
BEGIN
  IF n IS NULL OR who IS NULL OR m->>'format' IS DISTINCT FROM 'outpost-static-1'
    OR required IS NULL OR cardinality(required) NOT BETWEEN 1 AND 128
    OR array_ndims(required)<>1 OR l IS NULL OR NOT (l=ANY(required))
    OR EXISTS(SELECT FROM unnest(required) x WHERE x IS NULL OR x !~ '^[a-z]{2}(-[A-Z]{2})?$')
    THEN RAISE EXCEPTION 'Invalid publication'; END IF;
  SELECT array_agg(DISTINCT x ORDER BY x) INTO list FROM unnest(required) x;
  IF cardinality(list)<>cardinality(required) THEN RAISE EXCEPTION 'Duplicate locale'; END IF;
  PERFORM pg_advisory_xact_lock(hashtextextended(jsonb_build_array(n,k)::text,0));
  SELECT * INTO old FROM op.templates WHERE namespace_id=n AND id=k AND version=v AND locale=l;
  IF FOUND THEN
    IF old.digest IS DISTINCT FROM d OR old.manifest IS DISTINCT FROM m OR old.verified IS DISTINCT FROM trusted OR
       NOT EXISTS(SELECT FROM op.template_releases WHERE namespace_id=n AND id=k AND version=v AND locales=list)
    THEN RAISE EXCEPTION 'Immutable variant conflict' USING ERRCODE='PZ409'; END IF;
    RETURN false;
  END IF;
  SELECT * INTO family FROM op.template_releases WHERE namespace_id=n AND id=k AND version=v FOR UPDATE;
  IF FOUND THEN
    IF family.locales<>list OR family.verified<>trusted OR family.lifecycle<>'active' OR family.promoted OR
       EXISTS(SELECT FROM op.templates t WHERE namespace_id=n AND id=k AND version=v AND
          (t.manifest->'variables' IS DISTINCT FROM m->'variables' OR t.manifest->'commit' IS DISTINCT FROM m->'commit'
           OR t.manifest->'compiler' IS DISTINCT FROM m->'compiler'))
    THEN RAISE EXCEPTION 'Inconsistent release' USING ERRCODE='PZ409'; END IF;
  ELSE
    IF EXISTS(SELECT FROM op.template_releases WHERE namespace_id=n AND id=k AND version>v)
    THEN RAISE EXCEPTION 'Version regression' USING ERRCODE='PZ409'; END IF;
    INSERT INTO op.template_releases(namespace_id,id,version,locales,verified) VALUES(n,k,v,list,trusted);
  END IF;
  INSERT INTO op.templates(namespace_id,id,version,locale,digest,manifest,publisher,verified,attestation)
    VALUES(n,k,v,l,d,m,who,trusted,evidence);
  INSERT INTO op.audit(namespace_id,id,actor,reason,correlation)
    VALUES(n,gen_random_uuid()::text,who,'template stored '||d,gen_random_uuid()::text);
  RETURN true;
END
$store$;
--> statement-breakpoint
REVOKE ALL ON FUNCTION op.store_variant(jsonb,text[],text,boolean) FROM PUBLIC;
--> statement-breakpoint
CREATE FUNCTION op.publish_variant(m jsonb,required text[],evidence text,tenant text,app text,env text)
RETURNS boolean LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $publish$
BEGIN
  PERFORM FROM op.namespaces WHERE namespace_id=op.scope() AND tenant_id=tenant AND application_id=app AND environment=env FOR SHARE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Missing publication scope'; END IF;
  RETURN op.store_variant(m,required,evidence,true);
END
$publish$;
--> statement-breakpoint
REVOKE ALL ON FUNCTION op.publish_variant(jsonb,text[],text,text,text,text) FROM PUBLIC;
--> statement-breakpoint
GRANT EXECUTE ON FUNCTION op.publish_variant(jsonb,text[],text,text,text,text) TO op_template_ci;
--> statement-breakpoint
CREATE FUNCTION op.lock_release(k text,v integer,expected uuid,rehearsal boolean DEFAULT false)
RETURNS uuid LANGUAGE plpgsql SET search_path=pg_catalog AS $lock$
DECLARE
  n text:=op.scope(); who text:=nullif(current_setting('op.actor',true),'');
  prior uuid; next_id uuid; r op.template_releases;
BEGIN
  PERFORM pg_advisory_xact_lock(hashtextextended(jsonb_build_array(n,k)::text,0));
  SELECT a.revision INTO prior FROM op.template_locks a WHERE a.namespace_id=n AND a.id=k AND
    NOT EXISTS(SELECT FROM op.template_locks b WHERE b.namespace_id=n AND b.id=k AND b.previous=a.revision);
  SELECT * INTO r FROM op.template_releases WHERE namespace_id=n AND id=k AND version=v FOR UPDATE;
  IF NOT FOUND OR prior IS DISTINCT FROM expected OR r.lifecycle<>'active' OR r.verified IS DISTINCT FROM (NOT rehearsal)
    OR rehearsal IS NULL OR (SELECT count(*) FROM op.templates WHERE namespace_id=n AND id=k AND version=v)<>cardinality(r.locales)
    THEN RAISE EXCEPTION 'Incomplete or stale lock' USING ERRCODE='PZ409'; END IF;
  UPDATE op.template_releases SET promoted=true WHERE namespace_id=n AND id=k AND version=v;
  INSERT INTO op.template_locks(namespace_id,id,version,previous,actor) VALUES(n,k,v,prior,who) RETURNING revision INTO next_id;
  INSERT INTO op.audit(namespace_id,id,actor,reason,correlation)
    VALUES(n,gen_random_uuid()::text,who,'template locked',next_id::text);
  RETURN next_id;
END
$lock$;
--> statement-breakpoint
REVOKE ALL ON FUNCTION op.lock_release(text,integer,uuid,boolean) FROM PUBLIC;
--> statement-breakpoint
CREATE FUNCTION op.restrict_release(k text,v integer,restriction text)
RETURNS void LANGUAGE plpgsql SET search_path=pg_catalog AS $restrict$
DECLARE n text:=op.scope();
BEGIN
  IF restriction NOT IN ('deprecated','quarantined') THEN RAISE EXCEPTION 'Invalid restriction'; END IF;
  UPDATE op.template_releases SET lifecycle=restriction WHERE namespace_id=n AND id=k AND version=v
    AND lifecycle IN ('active','deprecated');
  IF NOT FOUND THEN RAISE EXCEPTION 'Unknown or quarantined release'; END IF;
  INSERT INTO op.audit(namespace_id,id,actor,reason,correlation)
    VALUES(n,gen_random_uuid()::text,nullif(current_setting('op.actor',true),''),'template '||restriction||' '||k||' '||v,gen_random_uuid()::text);
END
$restrict$;
--> statement-breakpoint
REVOKE ALL ON FUNCTION op.restrict_release(text,integer,text) FROM PUBLIC;
--> statement-breakpoint
CREATE FUNCTION op.read_variant(k text,v integer,l text,d text,rehearsal boolean DEFAULT false)
RETURNS jsonb LANGUAGE sql SET search_path=pg_catalog AS $read$
  SELECT t.manifest FROM op.templates t JOIN op.template_releases r USING(namespace_id,id,version)
    WHERE t.namespace_id=op.scope() AND t.id=k AND t.version=v AND t.locale=l AND t.digest=d
    AND t.verified=(NOT rehearsal) AND r.promoted AND r.lifecycle<>'quarantined' FOR SHARE OF t,r
$read$;
--> statement-breakpoint
REVOKE ALL ON FUNCTION op.read_variant(text,integer,text,text,boolean) FROM PUBLIC;
--> statement-breakpoint
CREATE FUNCTION op.resolve_variant(k text,v integer,l text,d text)
RETURNS jsonb LANGUAGE sql SECURITY DEFINER SET search_path=pg_catalog AS $read$
  SELECT op.read_variant(k,v,l,d,false)
$read$;
--> statement-breakpoint
REVOKE ALL ON FUNCTION op.resolve_variant(text,integer,text,text) FROM PUBLIC;
--> statement-breakpoint
GRANT EXECUTE ON FUNCTION op.resolve_variant(text,integer,text,text) TO op_api;
--> statement-breakpoint
CREATE FUNCTION op.guard_variant() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $guard$
BEGIN
  IF NEW.template_digest IS NULL OR NEW.state NOT IN ('queued','sending') THEN RETURN NEW; END IF;
  IF TG_OP='UPDATE' AND (OLD.state=NEW.state OR (OLD.state='sending' AND NEW.state='queued'))
    THEN RETURN NEW; END IF;
  IF NEW.namespace_id IS DISTINCT FROM op.scope() OR NOT EXISTS (
    SELECT FROM op.templates t JOIN op.template_releases r USING(namespace_id,id,version)
    WHERE t.namespace_id=NEW.namespace_id AND t.digest=NEW.template_digest AND t.verified
      AND r.promoted AND r.lifecycle<>'quarantined' FOR SHARE OF t,r)
  THEN RAISE EXCEPTION 'Template held' USING ERRCODE='PZ503'; END IF;
  RETURN NEW;
END
$guard$;
--> statement-breakpoint
REVOKE ALL ON FUNCTION op.guard_variant() FROM PUBLIC;
--> statement-breakpoint
CREATE TRIGGER guard_variant BEFORE INSERT OR UPDATE OF state ON op.messages FOR EACH ROW EXECUTE FUNCTION op.guard_variant();
--> statement-breakpoint
-- Skip a held queue head. The trigger rechecks under a release lock at reservation.
CREATE FUNCTION op.variant_available(d text) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog AS $available$
  SELECT EXISTS (
    SELECT FROM op.templates t JOIN op.template_releases r USING(namespace_id,id,version)
    WHERE t.namespace_id=op.scope() AND t.digest=d AND t.verified
      AND r.promoted AND r.lifecycle<>'quarantined')
$available$;
--> statement-breakpoint
REVOKE ALL ON FUNCTION op.variant_available(text) FROM PUBLIC;
--> statement-breakpoint
GRANT EXECUTE ON FUNCTION op.variant_available(text) TO op_worker;
--> statement-breakpoint
CREATE POLICY queued_template ON op.messages AS RESTRICTIVE FOR SELECT TO op_worker
  USING (state<>'queued' OR template_digest IS NULL OR op.variant_available(template_digest));
--> statement-breakpoint
-- Recheck quarantine under lock before spending an outstanding reservation.
CREATE OR REPLACE FUNCTION outpost_leases.consume(secret text)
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
  IF m.template_digest IS NOT NULL AND NOT EXISTS (
    SELECT FROM op.templates v JOIN op.template_releases r USING(namespace_id,id,version)
    WHERE v.namespace_id=t.ns AND v.digest=m.template_digest AND v.verified
      AND r.promoted AND r.lifecycle<>'quarantined' FOR SHARE OF v,r)
  THEN PERFORM set_config('op.namespace_id',previous_scope,true); RETURN; END IF;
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
RESET ROLE;
