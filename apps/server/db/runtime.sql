-- Initial installation only, as the dedicated Server migration administrator.
-- No login passwords in DDL. Provision independently through a protected channel.
BEGIN;
DO $target$
BEGIN
  IF current_database() <> 'outpost_server' THEN
    RAISE EXCEPTION 'Unexpected server database';
  END IF;
END
$target$;
CREATE ROLE outpost_server_app LOGIN NOINHERIT;
CREATE ROLE op_identity NOLOGIN NOINHERIT;
CREATE ROLE outpost_verifier LOGIN NOINHERIT;
REVOKE CONNECT,TEMPORARY ON DATABASE outpost_server FROM PUBLIC;
GRANT CONNECT ON DATABASE outpost_server TO outpost_server_app,outpost_verifier;
GRANT op_api,op_identity TO outpost_server_app WITH INHERIT FALSE, SET TRUE;
GRANT USAGE ON SCHEMA outpost_identity TO op_identity;
GRANT EXECUTE ON FUNCTION outpost_identity.resolve(uuid,text,text[]) TO op_identity;
GRANT USAGE ON SCHEMA public TO outpost_verifier;
GRANT SELECT,UPDATE(last_used_at) ON public.api_keys TO outpost_verifier;
COMMIT;
