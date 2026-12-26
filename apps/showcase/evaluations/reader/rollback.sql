-- Only after fencing the store and draining every catalog process.
BEGIN;
SET LOCAL lock_timeout='2s';
SELECT pg_advisory_xact_lock(13744683);
DO $$
DECLARE tab text;
BEGIN
 IF current_setting('outpost.cutover',true) IS DISTINCT FROM 'readers-drained'
 THEN RAISE EXCEPTION 'Drain required'; END IF;
 FOREACH tab IN ARRAY ARRAY['posts','post_tags','categories','tags','assets','blog_settings','redirects'] LOOP
  IF NOT EXISTS (SELECT FROM pg_trigger WHERE tgname='catalog_guard'
   AND tgfoid='postforge_reader.require_fence()'::regprocedure AND tgrelid=format('public.%I',tab)::regclass)
  THEN RAISE EXCEPTION 'Unexpected guard'; END IF;
  EXECUTE format('DROP TRIGGER catalog_guard ON public.%I',tab);
 END LOOP;
END $$;
DROP FUNCTION postforge_reader.require_fence();
COMMIT;
