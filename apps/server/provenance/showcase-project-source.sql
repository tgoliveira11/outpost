-- Run via psql -X -v ON_ERROR_STOP=1 -v owner_digest=... as the editorial
-- table owner. Pre-create a NOINHERIT login with no role memberships.
BEGIN;
DO $$
BEGIN
 IF current_database()<>'outpost_showcase' OR NOT EXISTS (
   SELECT FROM pg_roles WHERE rolname='outpost_check_outpost_showcase_v2'
   AND rolcanlogin AND NOT rolinherit AND NOT rolbypassrls AND NOT rolsuper
   AND NOT rolcreaterole AND NOT rolcreatedb
   AND NOT EXISTS(SELECT FROM pg_auth_members WHERE member=pg_roles.oid)
 ) OR has_table_privilege('outpost_check_outpost_showcase_v2','public.users','SELECT')
   OR has_table_privilege('outpost_check_outpost_showcase_v2','public.account_tokens','SELECT')
 THEN RAISE EXCEPTION 'Expected restricted showcase reader'; END IF;
END $$;
SELECT 1 / (:'owner_digest' ~ '^[0-9a-f]{64}$')::int;
GRANT CONNECT ON DATABASE outpost_showcase TO outpost_check_outpost_showcase_v2;
CREATE SCHEMA outpost_check;
REVOKE ALL ON SCHEMA outpost_check FROM PUBLIC;
GRANT USAGE ON SCHEMA outpost_check TO outpost_check_outpost_showcase_v2;
SELECT format($definition$
CREATE FUNCTION outpost_check.eligible(ns text,address text,channel text,kind text,ref text)
RETURNS boolean LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $check$
BEGIN
 IF ns IS DISTINCT FROM 'outpost-showcase-v2' OR channel IS DISTINCT FROM 'account'
   OR encode(sha256(convert_to(address,'UTF8')),'hex') IS DISTINCT FROM %L THEN RETURN false; END IF;
 IF kind='notice' AND ref='' THEN
   PERFORM FROM public.users u WHERE lower(u.email)=address AND u.status='active'
     AND u.email_verified_at IS NOT NULL FOR SHARE;
 ELSIF kind IN ('verify','reset') AND ref ~ '^[a-f0-9]{64}$' THEN
   PERFORM FROM public.users u JOIN public.account_tokens t ON t.user_id=u.id
     WHERE lower(u.email)=address AND u.status='active' AND lower(t.email)=address AND t.token_hash=ref
     AND t.expires_at>clock_timestamp()+interval '10 seconds' AND t.consumed_at IS NULL
     AND ((kind='verify' AND t.type='email_verification' AND u.email_verified_at IS NULL)
       OR (kind='reset' AND t.type='password_reset' AND u.email_verified_at IS NOT NULL))
     FOR SHARE OF u,t;
 ELSE RETURN false; END IF;
 RETURN FOUND;
END $check$
$definition$, :'owner_digest') \gexec
REVOKE ALL ON FUNCTION outpost_check.eligible(text,text,text,text,text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION outpost_check.eligible(text,text,text,text,text) TO outpost_check_outpost_showcase_v2;
COMMIT;
