-- Apply as neondb_owner in a single transaction after project receipts.
SET LOCAL ROLE op_owner;
CREATE TABLE op.resend_events(
  event_id text PRIMARY KEY CHECK (length(event_id)<=256 AND event_id ~ '^[A-Za-z0-9_-]+$'),
  receipt_id uuid NOT NULL,
  kind text NOT NULL CHECK (kind IN ('sent','delivered','delivery_delayed','bounced','hard_bounce','complained','failed','opened','clicked','suppressed','scheduled')),
  occurred_at timestamptz NOT NULL CHECK(isfinite(occurred_at)),
  received_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  namespace_id text, message_id text,
  CHECK ((namespace_id IS NULL)=(message_id IS NULL))
);
CREATE INDEX resend_pending ON op.resend_events(receipt_id) WHERE namespace_id IS NULL;
CREATE INDEX resend_history ON op.resend_events(namespace_id,message_id,occurred_at);
CREATE TABLE op.resend_blocks(
  namespace_id text NOT NULL, recipient_mac text NOT NULL, reason text NOT NULL,
  blocked_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  PRIMARY KEY(namespace_id,recipient_mac)
);
REVOKE ALL ON op.resend_events,op.resend_blocks FROM PUBLIC,op_api,op_worker,outpost_control;
CREATE FUNCTION op.resend_blocked(ns text,mac text) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog AS $$
 SELECT EXISTS(SELECT FROM op.resend_blocks WHERE namespace_id=ns AND recipient_mac=mac)
$$;

-- Both sides take the same transaction lock. Callbacks can arrive before acceptance.
CREATE FUNCTION op.resend_match(r uuid) RETURNS void
LANGUAGE plpgsql SET search_path=pg_catalog AS $$
DECLARE rec record; why text; previous_scope text:=current_setting('op.namespace_id',true);
BEGIN
 PERFORM pg_advisory_xact_lock(hashtextextended('resend:'||r::text,0));
 BEGIN
  PERFORM set_config('op.namespace_id','outpost-showcase',true);
  SELECT * INTO STRICT rec FROM (
    SELECT m.namespace_id,m.id,m.recipient_mac,m.purpose,true AS embedded
    FROM op.receipts t JOIN op.messages m ON (m.namespace_id,m.id)=(t.namespace_id,t.message_id)
    WHERE t.provider='resend' AND t.account='outpost-showcase' AND t.namespace_id='outpost-showcase'
      AND t.receipt_id=r::text
    UNION ALL
    SELECT m.namespace_id,m.id,m.recipient_mac,NULL::text,false
    FROM op.project_receipts t JOIN op.project_messages m ON (m.namespace_id,m.id)=(t.namespace_id,t.message_id)
    WHERE t.receipt_id=r::text
  ) x;
  PERFORM set_config('op.namespace_id',coalesce(previous_scope,''),true);
 EXCEPTION WHEN no_data_found THEN
   PERFORM set_config('op.namespace_id',coalesce(previous_scope,''),true);
   RETURN;
 END;
 WITH attached AS (
   UPDATE op.resend_events SET namespace_id=rec.namespace_id,message_id=rec.id
   WHERE receipt_id=r AND namespace_id IS NULL RETURNING kind
 ) SELECT min(kind) INTO why FROM attached WHERE kind IN ('hard_bounce','complained');
 IF why IS NOT NULL THEN
   INSERT INTO op.resend_blocks(namespace_id,recipient_mac,reason)
    VALUES(rec.namespace_id,rec.recipient_mac,why) ON CONFLICT DO NOTHING;
   IF rec.embedded THEN
    PERFORM set_config('op.namespace_id',rec.namespace_id,true);
    INSERT INTO op.suppressions(namespace_id,purpose,recipient_mac,reason)
      VALUES(rec.namespace_id,rec.purpose,rec.recipient_mac,why) ON CONFLICT DO NOTHING;
    PERFORM set_config('op.namespace_id',coalesce(previous_scope,''),true);
   END IF;
 END IF;
END $$;
CREATE FUNCTION op.resend_capture(e text,r uuid,k text,t timestamptz) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $$
BEGIN
 PERFORM pg_advisory_xact_lock(hashtextextended('resend:'||r::text,0));
 INSERT INTO op.resend_events(event_id,receipt_id,kind,occurred_at)
 VALUES(e,r,k,t) ON CONFLICT DO NOTHING;
 IF NOT FOUND AND NOT EXISTS(SELECT FROM op.resend_events
    WHERE event_id=e AND receipt_id=r AND kind=k AND occurred_at=t)
 THEN RAISE EXCEPTION 'Conflicting Resend event'; END IF;
 PERFORM op.resend_match(r);
END $$;
CREATE FUNCTION op.resend_receipt_added() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $$
BEGIN
 PERFORM op.resend_match(NEW.receipt_id::uuid);
 RETURN NEW;
END $$;
CREATE TRIGGER resend_after_showcase AFTER INSERT ON op.receipts
 FOR EACH ROW WHEN (NEW.provider='resend' AND NEW.account='outpost-showcase' AND NEW.namespace_id='outpost-showcase')
 EXECUTE FUNCTION op.resend_receipt_added();
CREATE TRIGGER resend_after_project AFTER INSERT ON op.project_receipts
 FOR EACH ROW EXECUTE FUNCTION op.resend_receipt_added();
REVOKE ALL ON FUNCTION op.resend_match(uuid),op.resend_capture(text,uuid,text,timestamptz),
 op.resend_receipt_added(),op.resend_blocked(text,text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION op.resend_blocked(text,text) TO neondb_owner;
GRANT EXECUTE ON FUNCTION op.resend_capture(text,uuid,text,timestamptz) TO neondb_owner;
RESET ROLE;
CREATE FUNCTION outpost_control_plane.resend_event(e text,r uuid,k text,t timestamptz) RETURNS void
LANGUAGE sql SECURITY DEFINER SET search_path=pg_catalog AS $$
 SELECT op.resend_capture(e,r,k,t)
$$;
REVOKE ALL ON FUNCTION outpost_control_plane.resend_event(text,uuid,text,timestamptz) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION outpost_control_plane.resend_event(text,uuid,text,timestamptz) TO outpost_control;
SET LOCAL ROLE op_owner;
CREATE FUNCTION op.purge_project_mail() RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $$
BEGIN
 UPDATE op.project_messages SET envelope=NULL WHERE state IN ('sent','suppressed','held','expired')
 AND expires_at<clock_timestamp()-interval '1 day' AND envelope IS NOT NULL;
 DELETE FROM op.resend_events WHERE received_at<clock_timestamp()-interval '90 days'
 OR (namespace_id IS NULL AND received_at<clock_timestamp()-interval '1 day');
END $$;
REVOKE EXECUTE ON FUNCTION op.purge_project_mail() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION op.purge_project_mail() TO op_retention;
RESET ROLE;
