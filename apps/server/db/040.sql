-- Run as one owner transaction. Only the operator can register verified domains.
DO $$ BEGIN
 IF current_database()<>'outpost_server' OR current_user<>'neondb_owner' THEN RAISE EXCEPTION 'Wrong target'; END IF;
END $$;
SET LOCAL ROLE op_owner;
CREATE TABLE op.sender_domains (
 domain text PRIMARY KEY, namespace_id text NOT NULL REFERENCES op.namespaces(namespace_id),
 verified boolean NOT NULL DEFAULT false
);
CREATE TABLE op.sender_settings (
 namespace_id text PRIMARY KEY REFERENCES op.namespaces(namespace_id),
 settings jsonb NOT NULL, revision integer NOT NULL DEFAULT 1
);
CREATE TABLE op.sender_changes (
 namespace_id text NOT NULL, revision integer NOT NULL, actor uuid NOT NULL,
 changed_at timestamptz NOT NULL DEFAULT clock_timestamp(), settings jsonb NOT NULL,
 PRIMARY KEY(namespace_id,revision)
);
REVOKE ALL ON op.sender_domains,op.sender_settings,op.sender_changes FROM PUBLIC,op_api,op_worker;
GRANT SELECT ON op.sender_domains TO neondb_owner;
GRANT SELECT,UPDATE ON op.sender_settings TO neondb_owner;
GRANT INSERT ON op.sender_changes TO neondb_owner;
INSERT INTO op.sender_domains VALUES ('mail.tgoliveira11.tech','outpost-showcase',true);
INSERT INTO op.sender_settings VALUES ('outpost-showcase',
 '{"domains":["mail.tgoliveira11.tech"],"defaultFrom":{"email":"noreply@mail.tgoliveira11.tech","name":"Outpost"},"custom":true,"replies":true}',1);
CREATE FUNCTION op.sender_policy(rev text) RETURNS jsonb LANGUAGE sql SECURITY DEFINER SET search_path=pg_catalog AS $$
 SELECT s.settings FROM op.sender_settings s WHERE s.namespace_id=op.scope()
 AND op.current_policy(rev)->>'domainVerified'='true'
 AND NOT EXISTS (SELECT FROM jsonb_array_elements_text(s.settings->'domains') d(v)
 WHERE NOT EXISTS (SELECT FROM op.sender_domains a WHERE a.namespace_id=s.namespace_id AND a.domain=d.v AND a.verified))
 FOR SHARE OF s
$$;
REVOKE ALL ON FUNCTION op.sender_policy(text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION op.sender_policy(text) TO op_api;
RESET ROLE;
CREATE FUNCTION outpost_control_plane.senders(actor uuid,sid uuid,expected integer,patch jsonb)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $$
DECLARE svc outpost_identity.services; ns text; allowed jsonb; s op.sender_settings;
BEGIN
 svc:=outpost_control_plane.showcase_guard(actor,sid);
 ns:=svc.namespace_id;
 SELECT jsonb_agg(domain ORDER BY domain) INTO allowed FROM op.sender_domains WHERE namespace_id=ns AND verified;
 SELECT * INTO STRICT s FROM op.sender_settings WHERE namespace_id=ns FOR UPDATE;
 IF patch IS NOT NULL THEN
  IF expected IS DISTINCT FROM s.revision OR allowed IS NULL OR
    (jsonb_typeof(patch->'domains')='array' AND allowed @> (patch->'domains')
     AND (patch->'domains') ? split_part(patch#>>'{defaultFrom,email}','@',2)
     AND jsonb_typeof(patch->'custom')='boolean' AND jsonb_typeof(patch->'replies')='boolean') IS NOT TRUE
    THEN RAISE EXCEPTION 'Invalid sender policy'; END IF;
  UPDATE op.sender_settings SET settings=patch,revision=revision+1 WHERE namespace_id=ns RETURNING * INTO s;
  INSERT INTO op.sender_changes(namespace_id,revision,actor,settings) VALUES(ns,s.revision,actor,patch);
 END IF;
 RETURN jsonb_build_object('project',ns,'available',allowed,'policy',s.settings,'revision',s.revision);
END $$;
REVOKE ALL ON FUNCTION outpost_control_plane.senders(uuid,uuid,integer,jsonb) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION outpost_control_plane.senders(uuid,uuid,integer,jsonb) TO outpost_control;
