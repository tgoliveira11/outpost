-- Apply after 001. Policy revisions are keyed by the authority's binding revision.
BEGIN;
SET LOCAL ROLE op_owner;
ALTER TABLE op.messages ADD COLUMN IF NOT EXISTS created_by_service text;
ALTER TABLE op.messages ALTER COLUMN created_by_service SET DEFAULT nullif(current_setting('op.actor', true),'');
CREATE OR REPLACE FUNCTION op.current_policy(rev text)
RETURNS jsonb LANGUAGE sql SECURITY DEFINER SET search_path = pg_catalog AS $$
  SELECT grants FROM op.policies
   WHERE namespace_id = op.scope() AND revision = rev
     AND grants->>'serviceAccountId' = current_setting('op.actor',true)
   FOR SHARE
$$;
REVOKE ALL ON FUNCTION op.current_policy(text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION op.current_policy(text) TO op_api;
COMMIT;
