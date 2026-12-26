-- Staging only. No credential, connection capability or change to existing writers.
DO $setup$
DECLARE a oid;
BEGIN
 IF current_database() <> 'outpost_showcase'
 OR to_regclass('postforge_reader.catalog') IS NULL
 OR to_regclass('postforge_reader.pending_proof') IS NOT NULL
 OR EXISTS(SELECT FROM pg_roles WHERE rolname='outpost_showcase_attestor')
 THEN RAISE EXCEPTION 'Unexpected target or duplicate installation'; END IF;
 CREATE ROLE outpost_showcase_attestor NOLOGIN NOINHERIT NOCREATEDB NOCREATEROLE NOREPLICATION NOBYPASSRLS;
 CREATE TABLE postforge_reader.pending_proof (
   tx xid8 PRIMARY KEY, binding text NOT NULL, generation uuid UNIQUE NOT NULL,
   etag text NOT NULL CHECK(length(etag) BETWEEN 1 AND 256),
   issued timestamptz NOT NULL DEFAULT clock_timestamp()
 );
 REVOKE ALL ON postforge_reader.pending_proof FROM PUBLIC;
 GRANT CONNECT ON DATABASE outpost_showcase TO outpost_showcase_attestor;
 GRANT USAGE ON SCHEMA postforge_reader TO outpost_showcase_attestor;
 GRANT INSERT(tx,binding,generation,etag) ON postforge_reader.pending_proof TO outpost_showcase_attestor;
 a:='outpost_showcase_attestor'::regrole;
 IF EXISTS(SELECT FROM pg_auth_members WHERE member=a OR (roleid=a AND NOT (member=current_user::regrole AND admin_option AND NOT inherit_option AND NOT set_option)))
 OR EXISTS(SELECT FROM pg_database WHERE datname IN ('outpost_server','outpost_vault') AND has_database_privilege(a,oid,'CONNECT'))
 OR EXISTS(SELECT FROM pg_class WHERE relnamespace IN ('public'::regnamespace,'postforge_reader'::regnamespace,'outpost_reader'::regnamespace)
   AND relkind IN ('r','p','v','m') AND oid<>'postforge_reader.pending_proof'::regclass
   AND (has_any_column_privilege(a,oid,'SELECT,UPDATE,INSERT,REFERENCES') OR has_table_privilege(a,oid,'DELETE,TRUNCATE,TRIGGER')))
 OR EXISTS(SELECT FROM pg_proc WHERE prosecdef AND prorettype <> 'trigger'::regtype
    AND pronamespace NOT IN ('pg_catalog'::regnamespace,'information_schema'::regnamespace)
    AND has_schema_privilege(a,pronamespace,'USAGE') AND has_function_privilege(a,oid,'EXECUTE'))
 OR has_any_column_privilege(a,'postforge_reader.pending_proof','SELECT,UPDATE,REFERENCES')
 OR has_table_privilege(a,'postforge_reader.pending_proof','INSERT,DELETE,TRUNCATE,TRIGGER')
 OR ARRAY(SELECT attname::text FROM pg_attribute WHERE attrelid='postforge_reader.pending_proof'::regclass
    AND attnum>0 AND NOT attisdropped AND has_column_privilege(a,attrelid,attnum,'INSERT') ORDER BY attname)
    <>ARRAY['binding','etag','generation','tx']
 THEN RAISE EXCEPTION 'Unexpected attestor privileges'; END IF;
END $setup$;
