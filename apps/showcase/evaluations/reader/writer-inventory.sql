-- Read-only inventory for an already active outpost_showcase endpoint.
-- No row contents, role secrets, role names for unknown logins or function bodies.
WITH targets AS (
  SELECT oid, relname, relowner FROM pg_class
  WHERE relnamespace='public'::regnamespace
    AND relname IN ('posts','post_tags','tags','categories','assets','blog_settings','redirects')
), roles AS (
  SELECT oid, rolsuper, rolbypassrls, rolreplication,
    CASE WHEN rolname IN ('outpost_showcase_publisher','outpost_showcase_app','outpost_showcase_writer')
      THEN rolname ELSE 'other' END AS actor
  FROM pg_roles WHERE rolcanlogin AND has_database_privilege(oid,current_database(),'CONNECT')
), capabilities AS (
  SELECT r.*, t.relname,
    pg_has_role(r.oid,t.relowner,'MEMBER') AS owner_path,
    has_any_column_privilege(r.oid,t.oid,'INSERT,UPDATE')
      OR has_table_privilege(r.oid,t.oid,'DELETE,TRUNCATE,TRIGGER') AS effective,
    EXISTS (SELECT FROM pg_roles m WHERE m.oid<>r.oid AND pg_has_role(r.oid,m.oid,'MEMBER')
      AND (has_any_column_privilege(m.oid,t.oid,'INSERT,UPDATE')
        OR has_table_privilege(m.oid,t.oid,'DELETE,TRUNCATE,TRIGGER'))) AS membership_path
  FROM roles r CROSS JOIN targets t
), routines AS (
  SELECT r.actor, count(DISTINCT p.oid) AS executable_definers
  FROM roles r JOIN pg_proc p ON p.prosecdef AND p.prorettype <> 'trigger'::regtype
    AND has_function_privilege(r.oid,p.oid,'EXECUTE')
    AND has_schema_privilege(r.oid,p.pronamespace,'USAGE')
    AND p.pronamespace NOT IN ('pg_catalog'::regnamespace,'information_schema'::regnamespace)
  GROUP BY r.actor
)
SELECT actor, count(DISTINCT oid) AS logins,
  count(DISTINCT relname) AS tables,
  count(DISTINCT oid) FILTER (WHERE owner_path) AS owner_paths,
  count(DISTINCT oid) FILTER (WHERE effective) AS writers,
  count(DISTINCT oid) FILTER (WHERE membership_path) AS membership_paths,
  count(DISTINCT oid) FILTER (WHERE rolsuper OR rolbypassrls OR rolreplication) AS exceptional,
  coalesce(max(executable_definers),0) AS executable_definers
FROM capabilities LEFT JOIN routines USING(actor)
WHERE current_database()='outpost_showcase'
GROUP BY actor ORDER BY actor;
