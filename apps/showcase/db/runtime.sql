-- Initial installation only. Apply reader.sql before provisioning the password.
BEGIN;
DO $target$
BEGIN
  IF current_database() <> 'outpost_showcase' THEN
    RAISE EXCEPTION 'Unexpected showcase database';
  END IF;
END
$target$;
CREATE ROLE outpost_showcase_app LOGIN NOINHERIT;
REVOKE CONNECT,TEMPORARY ON DATABASE outpost_showcase FROM PUBLIC;
GRANT CONNECT ON DATABASE outpost_showcase TO outpost_showcase_app;
COMMIT;
