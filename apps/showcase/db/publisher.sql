-- Apply once as migration owner in a single transaction, after reader.sql.
-- This backend login is for the protected PostForge application only.
-- Provision its password separately. Never grant this role to the public reader.
DO $guard$
BEGIN
  IF current_database() <> 'outpost_showcase' OR
     NOT EXISTS (SELECT FROM pg_class WHERE oid = 'public.blog_settings'::regclass AND relrowsecurity)
  THEN
    RAISE EXCEPTION 'Expected outpost_showcase with reader policies';
  END IF;
END
$guard$;
--> statement-breakpoint
CREATE ROLE outpost_showcase_publisher LOGIN NOINHERIT;
--> statement-breakpoint
GRANT CONNECT ON DATABASE outpost_showcase TO outpost_showcase_publisher;
--> statement-breakpoint
GRANT USAGE ON SCHEMA public TO outpost_showcase_publisher;
--> statement-breakpoint
ALTER ROLE outpost_showcase_publisher IN DATABASE outpost_showcase SET search_path = pg_catalog, public;
--> statement-breakpoint
-- Secure Auth inserts with Drizzle defaults for every modeled column.
-- Enforce normal account creation and forbid role and email changes.
ALTER TABLE public.users ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE POLICY publisher_user_read ON public.users FOR SELECT TO outpost_showcase_publisher USING (true);
--> statement-breakpoint
CREATE POLICY publisher_user_create ON public.users FOR INSERT TO outpost_showcase_publisher
WITH CHECK (role = 'user' AND status = 'active' AND email_verified_at IS NULL);
--> statement-breakpoint
CREATE POLICY publisher_user_update ON public.users FOR UPDATE TO outpost_showcase_publisher
USING (true) WITH CHECK (true);
--> statement-breakpoint
GRANT SELECT, INSERT, UPDATE (password_hash, password_updated_at, email_verified_at, updated_at)
ON public.users TO outpost_showcase_publisher;
--> statement-breakpoint
GRANT INSERT ON public.audit_events TO outpost_showcase_publisher;
--> statement-breakpoint
GRANT SELECT, INSERT, UPDATE ON public.account_sessions, public.passkey_credentials,
  public.user_two_factor_login_challenges, public.user_two_factor_login_tokens,
  public.user_two_factor_session_upgrades, public.login_attempt_counters
TO outpost_showcase_publisher;
--> statement-breakpoint
GRANT SELECT, INSERT, UPDATE, DELETE ON public.account_tokens, public.rate_limit_buckets,
  public.user_two_factor_settings, public.user_two_factor_backup_codes TO outpost_showcase_publisher;
--> statement-breakpoint
GRANT SELECT, INSERT, DELETE ON public.webauthn_challenges TO outpost_showcase_publisher;
--> statement-breakpoint
-- Drizzle uses RETURNING for editorial operations. Revisions stay append-only.
GRANT SELECT, INSERT, UPDATE ON public.posts TO outpost_showcase_publisher;
--> statement-breakpoint
GRANT SELECT, INSERT ON public.post_revisions TO outpost_showcase_publisher;
--> statement-breakpoint
GRANT SELECT, INSERT, UPDATE, DELETE ON public.assets, public.categories, public.tags TO outpost_showcase_publisher;
--> statement-breakpoint
GRANT SELECT, INSERT, DELETE ON public.post_tags, public.redirects TO outpost_showcase_publisher;
--> statement-breakpoint
-- The invoker-security publication trigger checks these two columns only.
GRANT SELECT (post_id, state) ON public.article_mcp_reviews TO outpost_showcase_publisher;
--> statement-breakpoint
CREATE POLICY publisher_categories ON public.categories TO outpost_showcase_publisher USING (true) WITH CHECK (true);
--> statement-breakpoint
CREATE POLICY publisher_tags ON public.tags TO outpost_showcase_publisher USING (true) WITH CHECK (true);
--> statement-breakpoint
CREATE POLICY publisher_links ON public.post_tags TO outpost_showcase_publisher USING (true) WITH CHECK (true);
--> statement-breakpoint
GRANT SELECT (key, value, updated_at) ON public.blog_settings TO outpost_showcase_publisher;
--> statement-breakpoint
CREATE POLICY publisher_public_settings ON public.blog_settings FOR SELECT TO outpost_showcase_publisher
USING (key IN ('blogTitle', 'blogDescription', 'baseUrl', 'postsPerPage', 'rssEnabled',
               'defaultSeoImage', 'language', 'locale', 'authorName', 'publisherName'));
