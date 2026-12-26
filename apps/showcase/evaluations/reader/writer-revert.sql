-- Include in the same transaction before removing the guards.
DROP POLICY fenced_links ON public.post_tags;
DROP POLICY fenced_categories ON public.categories;
DROP POLICY fenced_tags ON public.tags;
REVOKE UPDATE (generation,writer) ON postforge_reader.catalog FROM outpost_showcase_writer;
REVOKE SELECT, INSERT, UPDATE ON public.posts FROM outpost_showcase_writer;
REVOKE SELECT, INSERT, UPDATE, DELETE ON public.assets, public.tags, public.categories FROM outpost_showcase_writer;
REVOKE SELECT, INSERT, DELETE ON public.post_tags, public.redirects FROM outpost_showcase_writer;
