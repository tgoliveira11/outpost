-- Reference for the client database. Run in a transaction as its owner.
-- Bind the two psql variables to the assigned project and the SHA-256 hex
-- digest of the canonical owner address. No plaintext addresses in source.
-- Pre-create a dedicated NOINHERIT login with no table access or memberships.
SELECT format('outpost_check_%s', replace(:'project','-','_')) AS reader \gset
CREATE SCHEMA outpost_check;
REVOKE ALL ON SCHEMA outpost_check FROM PUBLIC;
SELECT format($definition$
 CREATE FUNCTION outpost_check.allowed(project text,recipient text) RETURNS boolean
 LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $check$
 SELECT coalesce($1=%L AND $2=lower($2) AND
 encode(sha256(convert_to($2,'UTF8')),'hex')=%L AND count(*)=1
 AND bool_and(u.status='active' AND u.email_verified_at IS NOT NULL AND u.status IS NOT NULL),false)
 FROM public.users u WHERE lower(u.email)=$2
 $check$
$definition$, :'project', :'owner_digest') \gexec
REVOKE ALL ON FUNCTION outpost_check.allowed(text,text) FROM PUBLIC;
GRANT USAGE ON SCHEMA outpost_check TO :"reader";
GRANT EXECUTE ON FUNCTION outpost_check.allowed(text,text) TO :"reader";
