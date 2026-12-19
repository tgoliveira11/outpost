-- Apply as the PostForge migration owner in outpost_showcase, in one transaction.
-- The public app signs in as outpost_showcase_app. Reconnect after setting its search path.
-- The editorial login is separate and requires its own policies before use.
DO $check$
BEGIN
  IF current_database() <> 'outpost_showcase' OR NOT EXISTS (
    SELECT FROM pg_roles WHERE rolname = 'outpost_showcase_app'
      AND NOT (rolsuper OR rolbypassrls OR rolcreaterole OR rolcreatedb OR rolreplication)
      AND NOT EXISTS (SELECT FROM pg_auth_members WHERE member = pg_roles.oid)
  ) THEN
    RAISE EXCEPTION 'Unexpected database or unsafe public reader';
  END IF;
END
$check$;
--> statement-breakpoint
CREATE SCHEMA IF NOT EXISTS outpost_reader;
--> statement-breakpoint
REVOKE ALL ON SCHEMA outpost_reader FROM PUBLIC;
--> statement-breakpoint
REVOKE ALL ON ALL TABLES IN SCHEMA public FROM outpost_showcase_app;
--> statement-breakpoint
GRANT USAGE ON SCHEMA outpost_reader, public TO outpost_showcase_app;
--> statement-breakpoint
-- Drizzle selects all modeled columns. Preserve its row shape without exposing
-- identities, internal filenames, object-store identifiers or editorial dates.
CREATE OR REPLACE VIEW outpost_reader.posts WITH (security_barrier = true) AS
SELECT id, title, slug, excerpt, content_markdown, content_html_cache,
       cover_asset_id, status, featured, pinned, pinned_priority, public_order,
       category_id, published_at, NULL::timestamptz AS scheduled_at,
       NULL::timestamptz AS unpublished_at, seo_title, seo_description,
       canonical_url, og_title, og_description, og_asset_id, reading_time_minutes,
       NULL::uuid AS created_by, NULL::uuid AS updated_by, created_at, updated_at
FROM public.posts
WHERE status = 'published' AND published_at IS NOT NULL AND published_at <= statement_timestamp();
--> statement-breakpoint
CREATE OR REPLACE VIEW outpost_reader.assets WITH (security_barrier = true) AS
SELECT a.id, a.post_id, NULL::text AS storage_provider, NULL::text AS storage_key,
       a.public_url, NULL::text AS original_filename, NULL::text AS safe_filename,
       a.mime_type, a.file_size_bytes, a.width, a.height, a.alt_text, a.caption,
       NULL::text AS hash, NULL::uuid AS created_by, a.created_at, a.updated_at
FROM public.assets a
JOIN outpost_reader.posts p ON p.id = a.post_id
WHERE a.id IN (p.cover_asset_id, p.og_asset_id) AND a.public_url LIKE 'https://%';
--> statement-breakpoint
GRANT SELECT ON outpost_reader.posts, outpost_reader.assets TO outpost_showcase_app;
--> statement-breakpoint
ALTER TABLE public.post_tags ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE public.categories ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE public.tags ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE public.blog_settings ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
DROP POLICY IF EXISTS reader_published_links ON public.post_tags;
--> statement-breakpoint
CREATE POLICY reader_published_links ON public.post_tags FOR SELECT TO outpost_showcase_app
USING (EXISTS (SELECT FROM outpost_reader.posts p WHERE p.id = post_tags.post_id));
--> statement-breakpoint
DROP POLICY IF EXISTS reader_categories ON public.categories;
--> statement-breakpoint
CREATE POLICY reader_categories ON public.categories FOR SELECT TO outpost_showcase_app
USING (EXISTS (SELECT FROM outpost_reader.posts p WHERE p.category_id = categories.id));
--> statement-breakpoint
DROP POLICY IF EXISTS reader_tags ON public.tags;
--> statement-breakpoint
CREATE POLICY reader_tags ON public.tags FOR SELECT TO outpost_showcase_app
USING (EXISTS (SELECT FROM public.post_tags pt WHERE pt.tag_id = tags.id));
--> statement-breakpoint
DROP POLICY IF EXISTS reader_settings ON public.blog_settings;
--> statement-breakpoint
CREATE POLICY reader_settings ON public.blog_settings FOR SELECT TO outpost_showcase_app
USING (key IN ('blogTitle', 'blogDescription', 'baseUrl', 'postsPerPage', 'rssEnabled',
               'defaultSeoImage', 'language', 'locale', 'authorName', 'publisherName'));
--> statement-breakpoint
GRANT SELECT (id, name, slug, created_at, updated_at) ON public.tags TO outpost_showcase_app;
--> statement-breakpoint
GRANT SELECT (id, name, slug, description, created_at, updated_at) ON public.categories TO outpost_showcase_app;
--> statement-breakpoint
GRANT SELECT (post_id, tag_id) ON public.post_tags TO outpost_showcase_app;
--> statement-breakpoint
GRANT SELECT (key, value, updated_at) ON public.blog_settings TO outpost_showcase_app;
--> statement-breakpoint
ALTER ROLE outpost_showcase_app IN DATABASE outpost_showcase SET search_path = pg_catalog, outpost_reader, public;
--> statement-breakpoint
-- On a missing slug PostForge resolves only local redirects to current publications.
CREATE OR REPLACE VIEW outpost_reader.redirects WITH (security_barrier = true) AS
SELECT r.id, r.source_path, r.target_path, r.status_code, r.created_at, r.updated_at
FROM public.redirects r JOIN outpost_reader.posts p ON r.target_path = '/blog/' || p.slug
WHERE r.source_path ~ '^/blog/[a-z0-9-]+$' AND r.target_path ~ '^/blog/[a-z0-9-]+$';
--> statement-breakpoint
GRANT SELECT ON outpost_reader.redirects TO outpost_showcase_app;
