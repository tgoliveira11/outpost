-- The only writer is the authenticated Server through project_mail.enqueue.
SET LOCAL ROLE op_owner;
CREATE TABLE op.project_messages(
 namespace_id text NOT NULL,id text NOT NULL UNIQUE,credential uuid NOT NULL,
 occurrence text NOT NULL CHECK(occurrence ~ '^[a-zA-Z0-9_-]{8,128}$'),
 request_mac text NOT NULL CHECK(request_mac ~ '^[0-9a-f]{64}$'),
 recipient_mac text NOT NULL CHECK(recipient_mac ~ '^[0-9a-f]{64}$'),
 stream text NOT NULL, envelope jsonb CHECK(op.is_pq_envelope(envelope)),
 revision integer NOT NULL, created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
 expires_at timestamptz NOT NULL, state text NOT NULL DEFAULT 'queued'
 CHECK(state IN ('queued','leased','signed','attempted','sent','held','expired','suppressed')),
 CHECK(envelope IS NOT NULL OR state IN ('expired','sent','suppressed','held')), binding text UNIQUE, deadline timestamptz,PRIMARY KEY(namespace_id,id),UNIQUE(namespace_id,occurrence)
);
CREATE INDEX project_due ON op.project_messages(state,created_at);
CREATE INDEX project_limit ON op.project_messages(namespace_id,created_at);
CREATE TABLE op.project_receipts(
 namespace_id text NOT NULL,message_id text NOT NULL,receipt_id text NOT NULL UNIQUE,
 PRIMARY KEY(namespace_id,message_id), FOREIGN KEY(namespace_id,message_id) REFERENCES op.project_messages);
REVOKE ALL ON op.project_messages,op.project_receipts FROM PUBLIC,op_api,op_worker,outpost_control;
GRANT EXECUTE ON FUNCTION op.is_pq_envelope(jsonb) TO neondb_owner;
GRANT SELECT,INSERT,UPDATE ON op.project_messages TO neondb_owner;
GRANT INSERT,SELECT ON op.project_receipts TO neondb_owner;
RESET ROLE;
CREATE FUNCTION project_mail.policy(k uuid) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $$
DECLARE p project_mail.projects;
BEGIN
 SELECT j.* INTO STRICT p FROM project_mail.projects j JOIN project_mail.keys b ON j.slug=b.project
 JOIN public.api_keys a ON a.id=b.id AND a.created_by=j.owner_id
 WHERE b.id=k AND j.enabled AND j.environment='production' AND a.scopes=ARRAY['messages:send']
 AND a.revoked_at IS NULL AND (a.expires_at IS NULL OR a.expires_at>clock_timestamp())
 AND to_jsonb(j.domains) @> (j.settings->'domains')
 AND NOT EXISTS(SELECT FROM unnest(j.domains) d WHERE NOT EXISTS(
 SELECT FROM op.sender_domains s WHERE s.domain=d AND s.namespace_id=j.slug AND s.verified))
 FOR SHARE OF j,b,a;
 RETURN to_jsonb(p)-'owner_id';
END $$;
CREATE FUNCTION project_mail.enqueue(k uuid,ns text,rev int,mid text,occ text,mac text,recipient text,
 channel text,snapshot jsonb,expiry timestamptz) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $$
DECLARE cfg jsonb; old op.project_messages;
BEGIN
 PERFORM pg_advisory_xact_lock(hashtextextended('admit:'||ns,0));
 cfg:=project_mail.policy(k);
 IF cfg->>'slug' IS DISTINCT FROM ns OR (cfg->>'revision')::int IS DISTINCT FROM rev OR
 (cfg->'streams' ? channel) IS NOT TRUE OR snapshot->>'keyId' IS DISTINCT FROM cfg->>'key_id'
 THEN RAISE EXCEPTION 'Denied' USING ERRCODE='42501'; END IF;
 SELECT * INTO old FROM op.project_messages WHERE namespace_id=ns AND occurrence=occ;
 IF FOUND THEN
   IF mac IS DISTINCT FROM old.request_mac THEN RAISE EXCEPTION 'Conflict' USING ERRCODE='PZ409'; END IF;
   RETURN jsonb_build_object('messageId',old.id,'deduplicated',true);
 END IF;
 IF expiry<=clock_timestamp() OR expiry>clock_timestamp()+interval '15 minutes'
 OR NOT EXISTS(SELECT FROM project_mail.recipients WHERE project=ns AND recipient_mac=recipient AND stream=channel AND valid_until>=expiry)
 OR op.resend_blocked(ns,recipient) THEN RAISE EXCEPTION 'Denied' USING ERRCODE='42501'; END IF;
 IF (SELECT count(*) FROM op.project_messages WHERE namespace_id=ns AND created_at>clock_timestamp()-interval '1 hour') >= (cfg->>'limit_hour')::int
 THEN RAISE EXCEPTION 'Limited' USING ERRCODE='PZ429'; END IF;
 INSERT INTO op.project_messages(namespace_id,id,credential,occurrence,request_mac,recipient_mac,stream,envelope,revision,expires_at)
 VALUES(ns,mid,k,occ,mac,recipient,channel,snapshot,rev,expiry);
 RETURN jsonb_build_object('messageId',mid,'state','queued');
END $$;
REVOKE ALL ON FUNCTION project_mail.policy(uuid),project_mail.enqueue(uuid,text,int,text,text,text,text,text,jsonb,timestamptz) FROM PUBLIC;
GRANT USAGE ON SCHEMA project_mail TO op_api;
GRANT EXECUTE ON FUNCTION project_mail.policy(uuid),project_mail.enqueue(uuid,text,int,text,text,text,text,text,jsonb,timestamptz) TO op_api;
