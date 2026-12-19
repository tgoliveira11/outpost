-- B22. Apply in one owner transaction. No operator grants are populated here.
DO $target$
BEGIN
  IF current_database()<>'outpost_server' OR current_user<>'neondb_owner'
     OR has_schema_privilege('outpost_control','op','USAGE')
     OR has_schema_privilege('outpost_control','outpost_identity','USAGE') THEN
    RAISE EXCEPTION 'Unexpected dashboard target or privileges';
  END IF;
END
$target$;
--> statement-breakpoint
CREATE TABLE outpost_control_plane.operator_grants (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  actor uuid NOT NULL REFERENCES public.users(id),
  namespace_id text NOT NULL, tenant_id text NOT NULL, application_id text NOT NULL, environment text NOT NULL,
  can_disable boolean NOT NULL DEFAULT false,
  expires_at timestamptz NOT NULL CHECK (isfinite(expires_at)),
  revoked_at timestamptz,
  UNIQUE(actor,namespace_id)
);
--> statement-breakpoint
CREATE TABLE outpost_control_plane.operator_audit (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(), occurred_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  grant_id uuid NOT NULL REFERENCES outpost_control_plane.operator_grants(id),
  actor uuid NOT NULL, service_id uuid NOT NULL, expected_revision uuid NOT NULL,
  reason text NOT NULL CHECK(reason IN ('incident','retirement','policy_change')),
  outcome text NOT NULL CHECK(outcome IN ('disabled','stale'))
);
--> statement-breakpoint
REVOKE ALL ON outpost_control_plane.operator_grants,outpost_control_plane.operator_audit FROM PUBLIC,outpost_control;
--> statement-breakpoint
SET LOCAL ROLE op_owner;
--> statement-breakpoint
CREATE FUNCTION op.dashboard_summary(ns text,tenant text,app text,env text) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $summary$
BEGIN
  PERFORM set_config('op.namespace_id',ns,true);
  PERFORM FROM op.namespaces n WHERE n.namespace_id=ns AND n.tenant_id=tenant
    AND n.application_id=app AND n.environment=env FOR SHARE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Scope unavailable'; END IF;
  RETURN jsonb_build_object(
    'routes',(SELECT coalesce(jsonb_agg(provider),'[]') FROM op.bindings WHERE namespace_id=ns),
    'tokens',(SELECT tokens::text FROM op.quota WHERE namespace_id=ns AND bucket='send'),
    'states',(SELECT coalesce(jsonb_object_agg(state,total),'{}') FROM
       (SELECT state,count(*) total FROM op.messages WHERE namespace_id=ns GROUP BY state) counts),
    'age',(SELECT floor(extract(epoch FROM statement_timestamp()-min(due_at)))::text
       FROM op.messages WHERE namespace_id=ns AND state='queued' AND due_at<=statement_timestamp()),
    'failures',(SELECT coalesce(jsonb_agg(id),'[]') FROM
       (SELECT id FROM op.messages WHERE namespace_id=ns AND state='failed' ORDER BY due_at DESC,id LIMIT 10) failed),
    'domains',(SELECT coalesce(jsonb_agg(DISTINCT split_part(grants->>'sender','@',2)),'[]')
       FROM op.policies WHERE namespace_id=ns AND grants->>'domainVerified'='true'
         AND grants->>'sender' LIKE '%@%'));
END
$summary$;
--> statement-breakpoint
REVOKE ALL ON FUNCTION op.dashboard_summary(text,text,text,text) FROM PUBLIC;
--> statement-breakpoint
GRANT EXECUTE ON FUNCTION op.dashboard_summary(text,text,text,text) TO neondb_owner;
--> statement-breakpoint
GRANT USAGE ON SCHEMA op TO neondb_owner;
--> statement-breakpoint
RESET ROLE;
--> statement-breakpoint
CREATE FUNCTION outpost_control_plane.dashboard(actor_id uuid,sid uuid,
  target_grant uuid DEFAULT NULL,target_service uuid DEFAULT NULL,expected uuid DEFAULT NULL,why text DEFAULT NULL)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $dashboard$
DECLARE
  g outpost_control_plane.operator_grants;
  result jsonb:='[]';
  outcome_code text;
  writing boolean:=target_grant IS NOT NULL;
BEGIN
  IF writing AND (target_service IS NULL OR expected IS NULL OR why IS NULL OR
      why NOT IN ('incident','retirement','policy_change')) THEN RAISE EXCEPTION 'Invalid request'; END IF;
  FOR g IN SELECT * FROM outpost_control_plane.operator_grants
    WHERE actor=actor_id AND revoked_at IS NULL AND expires_at>clock_timestamp()
      AND (NOT writing OR (id=target_grant AND can_disable)) ORDER BY id LIMIT 50
  LOOP
    IF writing THEN
      PERFORM FROM outpost_identity.services s WHERE s.service_id=target_service AND
        (s.namespace_id,s.tenant_id,s.application_id,s.environment)=
        (g.namespace_id,g.tenant_id,g.application_id,g.environment) FOR UPDATE;
      IF NOT FOUND THEN RAISE EXCEPTION 'Scope unavailable'; END IF;
    END IF;
    PERFORM FROM outpost_control_plane.operator_grants a
      JOIN public.users u ON u.id=a.actor
      JOIN public.account_sessions s ON s.user_id=u.id
      JOIN public.user_two_factor_settings f ON f.user_id=u.id
      WHERE a.id=g.id AND a.actor=actor_id AND a.revoked_at IS NULL AND a.expires_at>clock_timestamp()
      AND (a.namespace_id,a.tenant_id,a.application_id,a.environment)=(g.namespace_id,g.tenant_id,g.application_id,g.environment)
      AND a.can_disable=g.can_disable AND u.status='active' AND u.role='user'
      AND s.id=sid AND s.revoked_at IS NULL AND s.expires_at>clock_timestamp()
      AND s.created_at BETWEEN clock_timestamp()-interval '15 minutes' AND clock_timestamp()
      AND s.created_at>=u.email_verified_at AND s.created_at>=u.password_updated_at
      AND f.enabled AND f.secret_encrypted IS NOT NULL AND s.created_at>f.enabled_at
      FOR SHARE OF a,u,s,f;
    IF NOT FOUND THEN RAISE EXCEPTION 'Authorization expired'; END IF;
    IF writing THEN
      UPDATE outpost_identity.services SET enabled=false
        WHERE service_id=target_service AND enabled AND revision=expected;
      outcome_code:=CASE WHEN FOUND THEN 'disabled' ELSE 'stale' END;
      INSERT INTO outpost_control_plane.operator_audit(grant_id,actor,service_id,expected_revision,reason,outcome)
        VALUES(g.id,actor_id,target_service,expected,why,outcome_code);
      RETURN to_jsonb(outcome_code);
    END IF;
    result:=result||jsonb_build_array(jsonb_build_object(
      'grant',g.id,'application',g.application_id,'environment',g.environment,'tenant',g.tenant_id,'canDisable',g.can_disable,
      'summary',op.dashboard_summary(g.namespace_id,g.tenant_id,g.application_id,g.environment),
      'services',(SELECT coalesce(jsonb_agg(to_jsonb(record)),'[]') FROM (
        SELECT s.service_id,s.revision,s.enabled,s.expires_at,
          (SELECT count(*) FROM outpost_identity.bindings b JOIN public.api_keys k ON k.id=b.key_id
           WHERE b.service_id=s.service_id AND b.revision=s.revision AND b.revoked_at IS NULL
             AND k.revoked_at IS NULL AND b.expires_at>clock_timestamp() AND k.expires_at>clock_timestamp()) AS keys
        FROM outpost_identity.services s WHERE (s.namespace_id,s.tenant_id,s.application_id,s.environment)=
          (g.namespace_id,g.tenant_id,g.application_id,g.environment) ORDER BY s.service_id LIMIT 50) record),
      'audit',(SELECT coalesce(jsonb_agg(to_jsonb(record)),'[]') FROM (
        SELECT occurred_at,service_id,reason,outcome FROM outpost_control_plane.operator_audit
        WHERE grant_id=g.id AND actor=actor_id ORDER BY occurred_at DESC,id LIMIT 10) record)));
  END LOOP;
  IF writing THEN RAISE EXCEPTION 'Scope unavailable'; END IF;
  RETURN result;
END
$dashboard$;
--> statement-breakpoint
REVOKE ALL ON FUNCTION outpost_control_plane.dashboard(uuid,uuid,uuid,uuid,uuid,text) FROM PUBLIC;
--> statement-breakpoint
GRANT EXECUTE ON FUNCTION outpost_control_plane.dashboard(uuid,uuid,uuid,uuid,uuid,text) TO outpost_control;
