-- Apply in one transaction. No project is enrolled or enabled by installation.
DO $$ BEGIN
 IF current_database()<>'outpost_server' OR current_user<>'neondb_owner' THEN RAISE EXCEPTION 'Wrong target'; END IF;
END $$;
ALTER TABLE project_mail.projects ALTER COLUMN key_id DROP NOT NULL,
 ADD CONSTRAINT enabled_project_key CHECK(NOT enabled OR key_id IS NOT NULL);
SET LOCAL ROLE op_owner;
-- The namespace table uses forced RLS. Keep this setting local to the helper.
CREATE FUNCTION op.register_mail_namespace(ns text) RETURNS void
 LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $$
DECLARE prior text:=current_setting('op.namespace_id',true);
BEGIN
 PERFORM set_config('op.namespace_id',ns,true);
 INSERT INTO op.namespaces(namespace_id,tenant_id,application_id,environment)
 VALUES(ns,'tgoliveira11',ns,'production');
 PERFORM set_config('op.namespace_id',coalesce(prior,''),true);
END $$;
REVOKE ALL ON FUNCTION op.register_mail_namespace(text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION op.register_mail_namespace(text) TO neondb_owner;
GRANT UPDATE(namespace_id) ON op.sender_domains TO neondb_owner;
-- The old sender policy may have additional domains. Freeze all legacy sender
-- changes during the cutover, even when a request comes from an old deployment.
CREATE FUNCTION op.prevent_legacy_sender_update() RETURNS trigger
 LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $$
BEGIN
 IF OLD.namespace_id='outpost-showcase' AND EXISTS(
  SELECT FROM op.sender_domains WHERE domain='outpost.tgoliveira11.tech' AND namespace_id='outpost-showcase-v2')
 THEN RAISE EXCEPTION 'Legacy sender disabled'; END IF;
 RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION op.prevent_legacy_sender_update() FROM PUBLIC;
CREATE TRIGGER prevent_legacy_sender_update BEFORE UPDATE ON op.sender_settings
 FOR EACH ROW EXECUTE FUNCTION op.prevent_legacy_sender_update();
CREATE OR REPLACE FUNCTION op.sender_policy(rev text) RETURNS jsonb LANGUAGE sql SECURITY DEFINER SET search_path=pg_catalog AS $$
 SELECT s.settings FROM op.sender_settings s WHERE s.namespace_id=op.scope()
 AND op.current_policy(rev)->>'domainVerified'='true'
 AND (s.namespace_id<>'outpost-showcase' OR NOT EXISTS(
  SELECT FROM op.sender_domains WHERE domain='outpost.tgoliveira11.tech' AND namespace_id='outpost-showcase-v2'))
 AND NOT EXISTS (SELECT FROM jsonb_array_elements_text(s.settings->'domains') d(v)
 WHERE NOT EXISTS (SELECT FROM op.sender_domains a WHERE a.namespace_id=s.namespace_id AND a.domain=d.v AND a.verified))
 FOR SHARE OF s
$$;
-- Lock the legacy sender before admitting work, including from stale deployments.
CREATE FUNCTION op.guard_legacy_mail_write() RETURNS trigger
 LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $$
BEGIN
 PERFORM FROM op.sender_settings WHERE namespace_id='outpost-showcase' FOR SHARE;
 IF EXISTS(SELECT FROM op.sender_domains WHERE domain='outpost.tgoliveira11.tech' AND namespace_id='outpost-showcase-v2')
 THEN RAISE EXCEPTION 'Legacy sender disabled'; END IF;
 RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION op.guard_legacy_mail_write() FROM PUBLIC;
CREATE TRIGGER guard_legacy_mail_write BEFORE INSERT OR UPDATE OF state ON op.messages
 FOR EACH ROW WHEN (NEW.namespace_id='outpost-showcase' AND NEW.state IN ('queued','sending'))
 EXECUTE FUNCTION op.guard_legacy_mail_write();

CREATE FUNCTION op.check_legacy_handover() RETURNS void
 LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $$
DECLARE prior text:=current_setting('op.namespace_id',true);
BEGIN
 PERFORM set_config('op.namespace_id','outpost-showcase',true);
 IF EXISTS(SELECT FROM op.messages WHERE namespace_id='outpost-showcase' AND state IN ('queued','sending'))
  OR EXISTS(SELECT FROM op.suppressions WHERE namespace_id='outpost-showcase')
  OR EXISTS(SELECT FROM op.resend_blocks WHERE namespace_id='outpost-showcase')
  OR EXISTS(SELECT FROM op.account_blocks WHERE provider='resend' AND account='outpost-showcase')
 THEN RAISE EXCEPTION 'Reconcile legacy mail first'; END IF;
 PERFORM set_config('op.namespace_id',coalesce(prior,''),true);
END $$;
REVOKE ALL ON FUNCTION op.check_legacy_handover() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION op.check_legacy_handover() TO neondb_owner;
RESET ROLE;

-- One transitional alias. No other project can use the legacy domain.
CREATE OR REPLACE FUNCTION project_mail.policy(k uuid) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $$
DECLARE p project_mail.projects;
BEGIN
 SELECT j.* INTO STRICT p FROM project_mail.projects j JOIN project_mail.keys b ON j.slug=b.project
 JOIN public.api_keys a ON a.id=b.id AND a.created_by=j.owner_id
 WHERE b.id=k AND j.enabled AND j.environment='production' AND a.scopes=ARRAY['messages:send']
 AND a.revoked_at IS NULL AND (a.expires_at IS NULL OR a.expires_at>clock_timestamp())
 AND to_jsonb(j.domains) @> (j.settings->'domains')
 AND NOT EXISTS(SELECT FROM unnest(j.domains) d WHERE NOT EXISTS(
 SELECT FROM op.sender_domains s WHERE s.domain=d AND s.verified AND (s.namespace_id=j.slug OR
  (j.slug='outpost-showcase-v2' AND s.namespace_id='outpost-showcase' AND d='outpost.tgoliveira11.tech'))))
 FOR SHARE OF j,b,a;
 RETURN to_jsonb(p)-'owner_id';
END $$;

CREATE FUNCTION project_mail.admin(ns text,actor uuid,sid uuid,expected int,action text,patch jsonb)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $$
DECLARE
 p project_mail.projects;
 origin text:=patch->>'origin';
 host text:=patch->>'domain';
 channels text[];
 enrolled boolean;
 events boolean;
 legacy constant text:='outpost-showcase';
 replacement constant text:='outpost-showcase-v2';
 showcase_domain constant text:='outpost.tgoliveira11.tech';
 sender jsonb;
 credential uuid;
BEGIN
 IF action IS NULL OR ns IS NULL OR ns IN (legacy,'mlkem','showcase') THEN RAISE EXCEPTION 'Denied'; END IF;
 IF action IN ('create','settings') AND (origin IS NULL OR length(origin)>261 OR
  origin !~ '^https://([a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?[.])+[a-z]{2,63}$')
 THEN RAISE EXCEPTION 'Invalid origin'; END IF;
 IF action='create' THEN
  IF expected IS DISTINCT FROM 0 OR NOT EXISTS(SELECT FROM outpost_control_plane.showcase_authority WHERE owner_id=actor)
  THEN RAISE EXCEPTION 'Denied'; END IF;
  INSERT INTO project_mail.projects(slug,owner_id,environment,key_id,origins,streams,limit_hour)
  VALUES(ns,actor,'production',patch->>'keyId',ARRAY[origin],ARRAY['account'],30);
 END IF;
 PERFORM project_mail.guard(ns,actor,sid);
 SELECT * INTO STRICT p FROM project_mail.projects WHERE slug=ns;
 SELECT EXISTS(SELECT FROM project_mail.event_sources WHERE project=ns) INTO events;
 SELECT EXISTS(SELECT FROM project_mail.account_canaries WHERE project=ns) INTO enrolled;
 IF action NOT IN ('create','read') AND expected IS DISTINCT FROM p.revision THEN RAISE EXCEPTION 'Stale revision'; END IF;
 IF action NOT IN ('create','read','stop') AND (
  EXISTS(SELECT FROM project_mail.pilots WHERE project=ns) OR
  EXISTS(SELECT FROM op.project_messages WHERE namespace_id=ns AND state IN ('queued','leased','signed','attempted','held')))
 THEN RAISE EXCEPTION 'Reconcile first'; END IF;

 IF action='create' THEN
  PERFORM op.register_mail_namespace(ns);
  IF ns=replacement THEN
   SELECT s.settings INTO STRICT sender FROM op.sender_settings s
   JOIN op.sender_domains d ON d.namespace_id=s.namespace_id
   WHERE s.namespace_id=legacy AND d.domain=showcase_domain AND d.verified
   AND s.settings->'domains'=jsonb_build_array(showcase_domain)
   AND s.settings#>>'{defaultFrom,email}'='noreply@outpost.tgoliveira11.tech' FOR SHARE OF s,d;
   UPDATE project_mail.projects SET domains=ARRAY[showcase_domain],settings=sender WHERE slug=ns;
  END IF;
 ELSIF action='bind' AND p.key_id IS NULL AND NOT p.enabled AND patch->>'keyId' IS NOT NULL THEN
  UPDATE project_mail.projects SET key_id=patch->>'keyId' WHERE slug=ns;
 ELSIF action='domain' THEN
  -- Only operator-verified registrations can be assigned.
  IF host IS NULL OR length(host)>253 OR host !~ '^([a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?[.])+[a-z]{2,63}$'
   OR host=ANY(p.domains) THEN RAISE EXCEPTION 'Invalid domain'; END IF;
  IF NOT EXISTS(SELECT FROM op.sender_domains WHERE domain=host AND namespace_id=ns AND verified)
  THEN RAISE EXCEPTION 'Domain unavailable'; END IF;
  UPDATE project_mail.projects SET domains=array_append(domains,host) WHERE slug=ns;
 ELSIF action='settings' THEN
  channels:=ARRAY(SELECT jsonb_array_elements_text(patch->'streams'));
  IF NOT channels @> ARRAY['account'] OR cardinality(channels)<>(SELECT count(DISTINCT v) FROM unnest(channels) v)
    OR NOT channels <@ ARRAY['account','waitlist','incident','emergency','alert']
    OR (cardinality(channels)>1 AND NOT (events AND p.full_delivery))
    OR (p.enabled AND NOT p.full_delivery AND (patch->>'limit')::int>6)
  THEN RAISE EXCEPTION 'Invalid settings'; END IF;
  UPDATE project_mail.projects SET origins=ARRAY[origin] || p.origins[2:],streams=channels,limit_hour=(patch->>'limit')::int WHERE slug=ns;
 ELSIF action='stop' THEN
  PERFORM project_mail.stop_canary(ns,actor,sid);
 ELSIF action IN ('canary','resume','release','cutover') THEN
  SELECT a.id INTO STRICT credential FROM project_mail.keys j JOIN public.api_keys a ON a.id=j.id
   WHERE j.project=ns AND a.created_by=actor AND a.scopes=ARRAY['messages:send'] AND a.revoked_at IS NULL
   AND (a.expires_at IS NULL OR a.expires_at>clock_timestamp()) ORDER BY a.created_at DESC LIMIT 1 FOR SHARE OF a;
  IF p.key_id IS NULL OR ((p.settings->'domains') ? split_part(p.settings#>>'{defaultFrom,email}','@',2)) IS NOT TRUE
  THEN RAISE EXCEPTION 'Project incomplete'; END IF;
  IF action='canary' AND NOT enrolled AND NOT p.enabled AND NOT p.full_delivery AND p.streams=ARRAY['account']
   AND NOT EXISTS(SELECT FROM project_mail.recipients WHERE project=ns) AND NOT op.resend_blocked(ns,patch->>'mac') THEN
   INSERT INTO project_mail.account_canaries(project,recipient_mac,pilot_deadline)
    VALUES(ns,patch->>'mac',clock_timestamp());
   enrolled:=true;
   UPDATE project_mail.projects SET enabled=true,limit_hour=least(limit_hour,6) WHERE slug=ns;
  ELSIF action='resume' AND enrolled AND NOT p.enabled THEN
   UPDATE project_mail.projects SET enabled=true,limit_hour=CASE WHEN full_delivery THEN limit_hour ELSE least(limit_hour,6) END WHERE slug=ns;
  ELSIF action='release' AND enrolled AND p.enabled AND NOT p.full_delivery AND p.streams=ARRAY['account'] THEN
   UPDATE project_mail.projects SET full_delivery=true,limit_hour=30 WHERE slug=ns;
  ELSIF action='cutover' AND ns=replacement AND p.enabled AND p.full_delivery AND showcase_domain=ANY(p.domains) THEN
   PERFORM FROM op.sender_settings WHERE namespace_id=legacy
    AND settings#>>'{defaultFrom,email}'='noreply@outpost.tgoliveira11.tech' FOR UPDATE;
   IF NOT FOUND THEN RAISE EXCEPTION 'Legacy sender changed'; END IF;
   PERFORM op.check_legacy_handover();
   UPDATE op.sender_domains SET namespace_id=ns WHERE domain=showcase_domain AND namespace_id=legacy AND verified;
   IF NOT FOUND THEN RAISE EXCEPTION 'Transfer unavailable'; END IF;
  ELSE RAISE EXCEPTION 'Invalid transition'; END IF;
  PERFORM project_mail.policy(credential);
 ELSIF action='rollback' AND ns=replacement AND NOT p.enabled THEN
  UPDATE op.sender_domains SET namespace_id=legacy WHERE domain=showcase_domain AND namespace_id=ns AND verified;
  IF NOT FOUND THEN RAISE EXCEPTION 'Transfer unavailable'; END IF;
 ELSIF action<>'read' THEN RAISE EXCEPTION 'Invalid action'; END IF;
 IF action NOT IN ('read','stop') THEN
  IF action<>'create' THEN UPDATE project_mail.projects SET revision=revision+1 WHERE slug=ns; END IF;
  INSERT INTO project_mail.audit(project,actor,action) VALUES(ns,actor,'admin-'||action);
 END IF;
 SELECT * INTO STRICT p FROM project_mail.projects WHERE slug=ns;
 RETURN jsonb_build_object('slug',ns,'revision',p.revision,'domains',p.domains,'origins',p.origins,
  'streams',p.streams,'limit',p.limit_hour,'keyId',p.key_id,'settings',p.settings,'eventSources',events,
  'cutover',ns=replacement AND EXISTS(SELECT FROM op.sender_domains WHERE namespace_id=ns AND domain=showcase_domain),
  'state',CASE WHEN p.enabled AND p.full_delivery THEN 'live' WHEN p.enabled THEN 'active'
   WHEN enrolled THEN 'stopped' ELSE 'draft' END);
END $$;
REVOKE ALL ON FUNCTION project_mail.admin(text,uuid,uuid,int,text,jsonb) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION project_mail.admin(text,uuid,uuid,int,text,jsonb) TO outpost_control;
-- Supersede the fixed-budget path. Its pre-050 contract has no revision argument.
REVOKE EXECUTE ON FUNCTION project_mail.release_accounts(text,uuid,uuid) FROM outpost_control;
