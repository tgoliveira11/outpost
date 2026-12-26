-- Offline rehearsal only. Drain old writers and readers before any cutover.
-- Run as the offline owner. This script deliberately grants no privileges.
BEGIN;
SET LOCAL lock_timeout = '2s';
SELECT pg_advisory_xact_lock(13744683);
DO $$
DECLARE
 review_oid oid := to_regclass('public.article_mcp_reviews');
 writer_role regrole := 'outpost_showcase_writer'::regrole;
BEGIN
 IF current_database() <> 'outpost_showcase'
    OR current_setting('outpost.cutover',true) IS DISTINCT FROM 'writers-drained'
    OR NOT EXISTS (SELECT FROM postforge_reader.catalog WHERE singleton AND writer IS NULL)
    OR EXISTS (SELECT FROM pg_roles WHERE rolname='outpost_showcase_writer'
        AND (rolsuper OR rolcreaterole OR rolcreatedb OR rolbypassrls OR rolinherit))
    OR EXISTS (SELECT FROM pg_auth_members WHERE member='outpost_showcase_writer'::regrole)
    OR EXISTS (SELECT FROM pg_class WHERE relnamespace='public'::regnamespace
        AND relkind IN ('r','p','v','m')
        AND oid IS DISTINCT FROM review_oid
        AND relname NOT IN ('posts','post_tags','categories','tags','assets','blog_settings','redirects','post_revisions')
        AND (has_any_column_privilege('outpost_showcase_writer',oid,'SELECT,UPDATE,INSERT,REFERENCES')
          OR has_table_privilege('outpost_showcase_writer',oid,'DELETE,TRIGGER,TRUNCATE')))
 THEN RAISE EXCEPTION 'Unsafe writer or incomplete cutover'; END IF;
 -- The insert-only transaction fixture has no reviews. Never allow an
 -- installation that can publish by UPDATE without the invoker trigger.
 IF has_column_privilege(writer_role,'public.posts','status','UPDATE') AND
    (review_oid IS NULL OR NOT EXISTS (
      SELECT FROM pg_trigger t JOIN pg_proc p ON p.oid=t.tgfoid
      WHERE t.tgrelid='public.posts'::regclass AND t.tgname='guard_article_mcp_publication'
        AND t.tgenabled IN ('O','A') AND t.tgtype=19
        AND p.oid=to_regprocedure('public.guard_article_mcp_publication()')
        AND NOT p.prosecdef))
 THEN RAISE EXCEPTION 'Missing review trigger'; END IF;
 IF review_oid IS NOT NULL AND (
    has_table_privilege(writer_role,review_oid,'SELECT,INSERT,UPDATE,DELETE,TRUNCATE,REFERENCES,TRIGGER')
    OR has_any_column_privilege(writer_role,review_oid,'INSERT,UPDATE,REFERENCES')
    OR ARRAY(SELECT attname::text FROM pg_attribute
             WHERE attrelid=review_oid AND attnum>0 AND NOT attisdropped
               AND has_column_privilege(writer_role,review_oid,attnum,'SELECT')
             ORDER BY attname) <> ARRAY['post_id','state'])
 THEN RAISE EXCEPTION 'Unexpected review privileges'; END IF;
END $$;
CREATE FUNCTION postforge_reader.require_fence() RETURNS trigger LANGUAGE plpgsql
SECURITY DEFINER SET search_path=pg_catalog AS $$
BEGIN
 IF session_user <> 'outpost_showcase_writer' OR NOT EXISTS (
   SELECT FROM postforge_reader.catalog WHERE singleton AND writer=pg_current_xact_id()
 ) OR NOT EXISTS (
   SELECT FROM pg_locks WHERE pid=pg_backend_pid() AND locktype='advisory'
   AND classid=0 AND objid=13744683 AND objsubid=1 AND granted AND mode='ExclusiveLock'
 ) THEN RAISE EXCEPTION 'Coordinated publisher required'; END IF;
 RETURN NULL;
END $$;
REVOKE ALL ON FUNCTION postforge_reader.require_fence() FROM PUBLIC;
DO $$
DECLARE tab text;
BEGIN
 FOREACH tab IN ARRAY ARRAY['posts','post_tags','categories','tags','assets','blog_settings','redirects'] LOOP
  EXECUTE format('CREATE TRIGGER catalog_guard BEFORE INSERT OR UPDATE OR DELETE OR TRUNCATE ON public.%I FOR EACH STATEMENT EXECUTE FUNCTION postforge_reader.require_fence()',tab);
  EXECUTE format('ALTER TABLE public.%I ENABLE ALWAYS TRIGGER catalog_guard',tab);
 END LOOP;
END $$;
COMMIT;
