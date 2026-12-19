-- Apply after 050 in one owner transaction. No token, recipient or HTTP metadata.
DO $$ BEGIN
 IF current_database()<>'outpost_server' OR current_user<>'neondb_owner'
 OR to_regprocedure('project_mail.admin(text,uuid,uuid,integer,text,jsonb)') IS NULL
 THEN RAISE EXCEPTION 'Wrong target'; END IF;
END $$;

SET LOCAL ROLE op_owner;
CREATE TABLE op.showcase_open_tracking (
 namespace_id text NOT NULL CHECK(namespace_id='outpost-showcase-v2'),
 message_id text PRIMARY KEY,
 token_hash text UNIQUE NOT NULL CHECK(token_hash ~ '^[a-f0-9]{64}$'),
 created_at timestamptz NOT NULL,
 opened_at timestamptz,
 FOREIGN KEY(namespace_id,message_id) REFERENCES op.project_messages(namespace_id,id) ON DELETE CASCADE
);
CREATE INDEX showcase_tracking_age ON op.showcase_open_tracking(created_at,message_id);
REVOKE ALL ON op.showcase_open_tracking FROM PUBLIC,op_api,op_worker,outpost_control;
GRANT SELECT,INSERT,UPDATE(opened_at) ON op.showcase_open_tracking TO neondb_owner;
GRANT SELECT(namespace_id,message_id,receipt_id,kind,occurred_at) ON op.resend_events TO neondb_owner;

CREATE FUNCTION op.clean_showcase_tracking() RETURNS void
 LANGUAGE sql SECURITY DEFINER SET search_path=pg_catalog AS $$
 DELETE FROM op.showcase_open_tracking WHERE message_id IN (
  SELECT message_id FROM op.showcase_open_tracking WHERE created_at<=statement_timestamp()-interval '720 hours'
  ORDER BY created_at,message_id LIMIT 500 FOR UPDATE SKIP LOCKED
 )
$$;
REVOKE ALL ON FUNCTION op.clean_showcase_tracking() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION op.clean_showcase_tracking() TO neondb_owner;
-- Preserve the existing retention entry point and grants.
CREATE OR REPLACE FUNCTION op.purge_project_mail() RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $$
BEGIN
 UPDATE op.project_messages SET envelope=NULL WHERE state IN ('sent','suppressed','held','expired')
 AND expires_at<clock_timestamp()-interval '1 day' AND envelope IS NOT NULL;
 DELETE FROM op.resend_events WHERE received_at<clock_timestamp()-interval '90 days'
 OR (namespace_id IS NULL AND received_at<clock_timestamp()-interval '1 day');
 PERFORM op.clean_showcase_tracking();
END $$;
RESET ROLE;

CREATE FUNCTION project_mail.track_prepare(mid text,ticket text,digest text) RETURNS void
 LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $$
BEGIN
 INSERT INTO op.showcase_open_tracking(namespace_id,message_id,token_hash,created_at)
 SELECT m.namespace_id,m.id,digest,m.created_at FROM op.project_messages m
 WHERE m.namespace_id='outpost-showcase-v2' AND m.id=mid AND m.binding=ticket
 AND m.stream='account' AND m.state='attempted' AND m.deadline>clock_timestamp()
 AND m.xmin=pg_current_xact_id()::xid AND m.created_at>clock_timestamp()-interval '720 hours'
 FOR UPDATE OF m;
 IF NOT FOUND THEN RAISE EXCEPTION 'Tracking unavailable'; END IF;
 PERFORM op.clean_showcase_tracking();
END $$;

CREATE FUNCTION project_mail.track_open(digest text) RETURNS void
 LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $$
BEGIN
 UPDATE op.showcase_open_tracking t SET opened_at=clock_timestamp()
 FROM op.project_messages m
 WHERE t.token_hash=digest AND t.opened_at IS NULL
 AND t.created_at>clock_timestamp()-interval '720 hours'
 AND (m.namespace_id,m.id)=(t.namespace_id,t.message_id)
 AND m.stream='account' AND m.state IN ('attempted','sent');
END $$;

CREATE FUNCTION project_mail.track_report(actor uuid,sid uuid) RETURNS jsonb
 LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $$
BEGIN
 PERFORM project_mail.guard('outpost-showcase-v2',actor,sid);
 RETURN (
  WITH recent AS (
   SELECT t.namespace_id,t.message_id,t.created_at,t.opened_at,r.receipt_id
   FROM op.showcase_open_tracking t JOIN op.project_messages m
    ON (m.namespace_id,m.id)=(t.namespace_id,t.message_id)
   JOIN op.project_receipts r ON (r.namespace_id,r.message_id)=(t.namespace_id,t.message_id)
   WHERE t.created_at>statement_timestamp()-interval '720 hours' AND m.state='sent' AND m.stream='account'
   ORDER BY t.created_at DESC,t.message_id DESC LIMIT 10
  )
  SELECT coalesce(jsonb_agg(jsonb_build_object(
   'id',s.message_id,'createdAt',s.created_at,'openedAt',s.opened_at,
   'deliveredAt',(SELECT min(e.occurred_at) FROM op.resend_events e
     WHERE e.receipt_id=s.receipt_id::uuid AND e.namespace_id=s.namespace_id
     AND e.message_id=s.message_id AND e.kind='delivered'))
   ORDER BY s.created_at DESC,s.message_id DESC),'[]'::jsonb)
  FROM recent s
 );
END $$;
REVOKE ALL ON FUNCTION project_mail.track_prepare(text,text,text),project_mail.track_open(text),
 project_mail.track_report(uuid,uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION project_mail.track_prepare(text,text,text),project_mail.track_open(text),
 project_mail.track_report(uuid,uuid) TO outpost_control;
