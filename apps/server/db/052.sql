-- Apply atomically after 051. Old callers remain pinned to Outpost.
DO $$ BEGIN
 IF current_database()<>'outpost_server' OR current_user<>'neondb_owner'
 OR to_regprocedure('project_mail.track_report(uuid,uuid)') IS NULL
 THEN RAISE EXCEPTION 'Wrong target'; END IF;
END $$;
SET LOCAL ROLE op_owner;
ALTER TABLE op.showcase_open_tracking
 DROP CONSTRAINT showcase_open_tracking_namespace_id_check,
 ADD CONSTRAINT showcase_open_tracking_namespace_id_check
 CHECK(namespace_id IN ('outpost-showcase-v2','postforge-showcase'));
CREATE INDEX showcase_tracking_project_age ON op.showcase_open_tracking(namespace_id,created_at,message_id);
RESET ROLE;

-- Only the wrappers below can select a tracking namespace. Keep the 051
-- retention function shared, with the same bounded batch for both clients.
CREATE FUNCTION project_mail.scoped_track_prepare(ns text,mid text,ticket text,digest text) RETURNS void
 LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $$
BEGIN
 INSERT INTO op.showcase_open_tracking(namespace_id,message_id,token_hash,created_at)
 SELECT m.namespace_id,m.id,digest,m.created_at FROM op.project_messages m
 WHERE m.namespace_id=ns AND m.id=mid AND m.binding=ticket
 AND m.stream='account' AND m.state='attempted' AND m.deadline>clock_timestamp()
 AND m.xmin=pg_current_xact_id()::xid AND m.created_at>clock_timestamp()-interval '720 hours'
 FOR UPDATE OF m;
 IF NOT FOUND THEN RAISE EXCEPTION 'Tracking unavailable'; END IF;
 PERFORM op.clean_showcase_tracking();
END $$;

CREATE FUNCTION project_mail.scoped_track_open(ns text,digest text) RETURNS void
 LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $$
BEGIN
 UPDATE op.showcase_open_tracking t SET opened_at=clock_timestamp()
 FROM op.project_messages m
 WHERE t.namespace_id=ns AND t.token_hash=digest AND t.opened_at IS NULL
 AND t.created_at>clock_timestamp()-interval '720 hours'
 AND (m.namespace_id,m.id)=(t.namespace_id,t.message_id)
 AND m.stream='account' AND m.state IN ('attempted','sent');
END $$;

CREATE FUNCTION project_mail.scoped_track_report(ns text,actor uuid,sid uuid) RETURNS jsonb
 LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $$
BEGIN
 PERFORM project_mail.guard(ns,actor,sid);
 RETURN (
  WITH recent AS (
   SELECT t.namespace_id,t.message_id,t.created_at,t.opened_at,r.receipt_id
   FROM op.showcase_open_tracking t JOIN op.project_messages m
    ON (m.namespace_id,m.id)=(t.namespace_id,t.message_id)
   JOIN op.project_receipts r ON (r.namespace_id,r.message_id)=(t.namespace_id,t.message_id)
   WHERE t.namespace_id=ns AND t.created_at>statement_timestamp()-interval '720 hours' AND m.state='sent' AND m.stream='account'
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
REVOKE ALL ON FUNCTION project_mail.scoped_track_prepare(text,text,text,text),
 project_mail.scoped_track_open(text,text),project_mail.scoped_track_report(text,uuid,uuid)
 FROM PUBLIC,outpost_control;

CREATE OR REPLACE FUNCTION project_mail.track_prepare(mid text,ticket text,digest text) RETURNS void
 LANGUAGE sql SECURITY DEFINER SET search_path=pg_catalog AS $$
 SELECT project_mail.scoped_track_prepare('outpost-showcase-v2',mid,ticket,digest)
$$;
CREATE OR REPLACE FUNCTION project_mail.track_open(digest text) RETURNS void
 LANGUAGE sql SECURITY DEFINER SET search_path=pg_catalog AS $$
 SELECT project_mail.scoped_track_open('outpost-showcase-v2',digest)
$$;
CREATE OR REPLACE FUNCTION project_mail.track_report(actor uuid,sid uuid) RETURNS jsonb
 LANGUAGE sql SECURITY DEFINER SET search_path=pg_catalog AS $$
 SELECT project_mail.scoped_track_report('outpost-showcase-v2',actor,sid)
$$;

CREATE FUNCTION project_mail.track_prepare(ns text,mid text,ticket text,digest text) RETURNS void
 LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $$
BEGIN
 IF ns IS DISTINCT FROM 'postforge-showcase' THEN RAISE EXCEPTION 'Tracking unavailable'; END IF;
 PERFORM project_mail.scoped_track_prepare(ns,mid,ticket,digest);
END $$;
CREATE FUNCTION project_mail.track_open(ns text,digest text) RETURNS void
 LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $$
BEGIN
 IF ns='postforge-showcase' THEN PERFORM project_mail.scoped_track_open(ns,digest); END IF;
END $$;
CREATE FUNCTION project_mail.track_report(ns text,actor uuid,sid uuid) RETURNS jsonb
 LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $$
BEGIN
 IF ns IS DISTINCT FROM 'postforge-showcase' THEN RAISE EXCEPTION 'Denied'; END IF;
 RETURN project_mail.scoped_track_report(ns,actor,sid);
END $$;
REVOKE ALL ON FUNCTION project_mail.track_prepare(text,text,text,text),project_mail.track_open(text,text),
 project_mail.track_report(text,uuid,uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION project_mail.track_prepare(text,text,text,text),project_mail.track_open(text,text),
 project_mail.track_report(text,uuid,uuid) TO outpost_control;
