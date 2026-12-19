-- Apply once in one owner transaction before enabling ordinary showcase admission.
-- Manual validation still requires its one separately provisioned quota token.
DO $$
BEGIN
 IF current_database()<>'outpost_server' OR current_user<>'neondb_owner' OR
   to_regclass('outpost_leases.showcase') IS NULL THEN RAISE EXCEPTION 'Invalid migration target'; END IF;
END $$;
SET LOCAL ROLE op_owner;
CREATE TABLE outpost_leases.showcase_window (
 singleton boolean PRIMARY KEY CHECK(singleton),
 admitted timestamptz[] NOT NULL CHECK(cardinality(admitted)<=30)
);
REVOKE ALL ON outpost_leases.showcase_window FROM PUBLIC;
INSERT INTO outpost_leases.showcase_window VALUES(true,'{}');

CREATE FUNCTION op.showcase_admit() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $$
DECLARE
 command_key text;
 history timestamptz[];
 instant timestamptz;
BEGIN
 IF op.scope() IS DISTINCT FROM 'outpost-showcase' OR NEW.provider<>'resend'
    OR NEW.account<>'outpost-showcase' OR NEW.sender<>'server@mail.tgoliveira11.tech'
    OR NEW.state<>'queued' OR NEW.generation<>1 OR NEW.lane<>'standard'
    OR NOT EXISTS(SELECT FROM op.namespaces WHERE namespace_id=NEW.namespace_id AND environment='production')
 THEN RAISE EXCEPTION 'Showcase unavailable' USING ERRCODE='PZ503'; END IF;
 SELECT idempotency_key INTO STRICT command_key FROM op.commands
 WHERE namespace_id=NEW.namespace_id AND message_id=NEW.id AND operation='send'
   AND expires_at>clock_timestamp() FOR SHARE;
 IF command_key='showcase_validation_v1' THEN RETURN NEW; END IF;

 -- One serialized, bounded history across every deployment and key rotation.
 SELECT admitted INTO STRICT history FROM outpost_leases.showcase_window WHERE singleton FOR UPDATE;
 instant:=clock_timestamp();
 IF NEW.expires_at<=instant THEN RAISE EXCEPTION 'Expired' USING ERRCODE='PZ503'; END IF;
 history:=ARRAY(SELECT ts FROM unnest(history) AS ts WHERE ts>instant-interval '1 hour');
 IF cardinality(history)>=30 THEN RAISE EXCEPTION 'Showcase limited' USING ERRCODE='PZ429'; END IF;
 UPDATE outpost_leases.showcase_window SET admitted=array_append(history,instant) WHERE singleton;
 -- The existing send path immediately debits this credit. Rollback undoes both.
 UPDATE op.quota SET tokens=tokens+1 WHERE namespace_id=NEW.namespace_id AND bucket='send';
 IF NOT FOUND THEN RAISE EXCEPTION 'Showcase unavailable' USING ERRCODE='PZ503'; END IF;
 RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION op.showcase_admit() FROM PUBLIC;
CREATE TRIGGER showcase_admission AFTER INSERT ON op.messages FOR EACH ROW
 WHEN (NEW.namespace_id='outpost-showcase' AND NEW.purpose='showcase-identity')
 EXECUTE FUNCTION op.showcase_admit();
RESET ROLE;
