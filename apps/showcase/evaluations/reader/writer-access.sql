-- Include inside the guarded cutover transaction, never as a separate grant.
DO $$
BEGIN
 IF current_database() <> 'outpost_showcase'
 OR current_setting('outpost.cutover',true) IS DISTINCT FROM 'writers-drained'
 OR NOT EXISTS (SELECT FROM pg_locks WHERE pid=pg_backend_pid() AND locktype='advisory'
   AND classid=0 AND objid=13744683 AND objsubid=1 AND granted AND mode='ExclusiveLock')
 THEN RAISE EXCEPTION 'Expected maintenance lock'; END IF;
END $$;
GRANT SELECT, UPDATE (generation,writer) ON postforge_reader.catalog TO outpost_showcase_writer;
GRANT SELECT, INSERT, UPDATE ON public.posts TO outpost_showcase_writer;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.assets, public.tags, public.categories TO outpost_showcase_writer;
GRANT SELECT, INSERT, DELETE ON public.post_tags, public.redirects TO outpost_showcase_writer;
CREATE POLICY fenced_tags ON public.tags TO outpost_showcase_writer USING (true) WITH CHECK (true);
CREATE POLICY fenced_categories ON public.categories TO outpost_showcase_writer USING (true) WITH CHECK (true);
CREATE POLICY fenced_links ON public.post_tags TO outpost_showcase_writer USING (true) WITH CHECK (true);
