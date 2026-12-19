-- One claim, one Broker opening, one provider attempt. Hold ambiguity.
CREATE FUNCTION project_mail.claim() RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $$
DECLARE m op.project_messages;
BEGIN
 UPDATE op.project_messages SET state='held' WHERE state IN ('signed','attempted') AND deadline<=clock_timestamp();
 UPDATE op.project_messages SET state='queued',binding=NULL,deadline=NULL WHERE state='leased' AND deadline<=clock_timestamp();
 UPDATE op.project_messages SET state='expired' WHERE state='queued' AND expires_at<=clock_timestamp();
 SELECT q.* INTO m FROM op.project_messages q JOIN project_mail.projects p ON p.slug=q.namespace_id
 JOIN project_mail.keys b ON b.id=q.credential AND b.project=p.slug JOIN public.api_keys a ON a.id=b.id
 WHERE q.state='queued' AND p.enabled AND p.revision=q.revision AND p.environment='production' AND a.revoked_at IS NULL
 AND (a.expires_at IS NULL OR a.expires_at>clock_timestamp()) AND q.stream=ANY(p.streams)
 AND EXISTS(SELECT FROM project_mail.recipients r WHERE r.project=q.namespace_id AND r.recipient_mac=q.recipient_mac
 AND r.stream=q.stream AND r.valid_until>=q.expires_at)
 AND q.expires_at>clock_timestamp()+interval '12 seconds'
 ORDER BY q.created_at LIMIT 1 FOR UPDATE OF q SKIP LOCKED;
 IF NOT FOUND THEN RETURN NULL; END IF;
 IF op.resend_blocked(m.namespace_id,m.recipient_mac) THEN
  UPDATE op.project_messages SET state='suppressed' WHERE id=m.id; RETURN NULL;
 END IF;
 UPDATE op.project_messages SET state='leased',binding=encode(sha256(convert_to(gen_random_uuid()::text||id,'UTF8')),'hex'),
 deadline=date_trunc('milliseconds',least(expires_at,clock_timestamp()+interval '85 seconds'))
 WHERE id=m.id RETURNING * INTO m;
 RETURN jsonb_build_object('id',m.id,'namespace',m.namespace_id,'snapshot',m.envelope::text,
 'binding',m.binding,'expires',(extract(epoch FROM m.deadline)*1000)::bigint);
END $$;
CREATE FUNCTION project_mail.fence(mid text,ticket text,step text,digest text,receipt uuid) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $$
DECLARE m op.project_messages; cfg jsonb;
BEGIN
 SELECT * INTO STRICT m FROM op.project_messages WHERE id=mid AND binding=ticket FOR UPDATE;
 IF step='finish' AND m.state='attempted' THEN
  IF receipt IS NOT NULL THEN INSERT INTO op.project_receipts VALUES(m.namespace_id,mid,receipt::text); END IF;
  UPDATE op.project_messages SET state=CASE WHEN receipt IS NULL THEN 'held' ELSE 'sent' END WHERE id=mid;
  RETURN jsonb_build_object('accepted',receipt IS NOT NULL);
 END IF;
 cfg:=project_mail.policy(m.credential);
 IF (cfg->>'revision')::int IS DISTINCT FROM m.revision OR cfg->>'slug' IS DISTINCT FROM m.namespace_id OR cfg->>'key_id' IS DISTINCT FROM m.envelope->>'keyId'
 OR (cfg->'streams' ? m.stream) IS NOT TRUE OR m.deadline<=clock_timestamp()+interval '10 seconds'
 OR NOT EXISTS(SELECT FROM project_mail.recipients WHERE project=m.namespace_id AND recipient_mac=m.recipient_mac
 AND stream=m.stream AND valid_until>=m.expires_at)
 OR op.resend_blocked(m.namespace_id,m.recipient_mac) THEN RAISE EXCEPTION 'Denied'; END IF;
 IF step='sign' AND m.state='leased' AND encode(sha256(convert_to(m.envelope::text,'UTF8')),'hex')=digest THEN
  UPDATE op.project_messages SET state='signed' WHERE id=mid;
 ELSIF step='reserve' AND m.state='signed' THEN
  UPDATE op.project_messages SET state='attempted' WHERE id=mid;
 ELSE RAISE EXCEPTION 'Invalid lease'; END IF;
 RETURN jsonb_build_object('namespace',m.namespace_id,'recipientMac',m.recipient_mac,'stream',m.stream,
 'expiry',(extract(epoch FROM m.expires_at)*1000)::bigint,'keyId',m.envelope->>'keyId',
 'expires',(extract(epoch FROM m.deadline)*1000)::bigint);
END $$;
REVOKE ALL ON FUNCTION project_mail.claim(),project_mail.fence(text,text,text,text,uuid) FROM PUBLIC;
GRANT USAGE ON SCHEMA project_mail TO op_showcase_worker;
GRANT EXECUTE ON FUNCTION project_mail.claim() TO op_showcase_worker;
GRANT EXECUTE ON FUNCTION project_mail.fence(text,text,text,text,uuid) TO outpost_control;
