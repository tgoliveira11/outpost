// Render the reviewed 001 migration for the dedicated Neon Server database.
// This module never connects to a database or manages login credentials.
export function bootstrap(sql) {
  const replaceOnce = (before, after) => {
    if (!sql.includes(before) || sql.indexOf(before) !== sql.lastIndexOf(before)) {
      throw new Error("Unexpected 001.sql structure. Review the Neon bootstrap.");
    }
    sql = sql.replace(before, () => after);
  };
  replaceOnce("-- Server G1 only. Run as bootstrap superuser in a dedicated disposable cluster.",
    "-- Dedicated Neon Server database only. Run as neondb_owner.");
  replaceOnce("  IF NOT fresh AND NOT EXISTS (", `  IF current_database() <> 'outpost_server' OR current_user <> 'neondb_owner'
     OR current_setting('server_version_num')::integer < 160000 THEN
    RAISE EXCEPTION 'Unexpected Server migration target';
  END IF;
  IF NOT fresh AND NOT EXISTS (`);
  // PostgreSQL 16+ CREATEROLE gives the creator ADMIN, but not SET by default.
  // Request SET for the object owner only. Never request automatic inheritance.
  replaceOnce(`      EXECUTE format('CREATE ROLE %I NOLOGIN NOINHERIT NOBYPASSRLS', r);
    ELSIF NOT EXISTS (`, `      PERFORM set_config('createrole_self_grant',
        CASE WHEN r = 'op_owner' THEN 'set' ELSE '' END, true);
      EXECUTE format('CREATE ROLE %I NOLOGIN NOINHERIT', r);
    END IF;
    IF NOT EXISTS (`);
  replaceOnce("    COMMENT ON SCHEMA op IS 'Outpost Server 001';", "");
  replaceOnce("SET LOCAL ROLE op_owner;", `SET LOCAL ROLE op_owner;
COMMENT ON SCHEMA op IS 'Outpost Server 001';`);
  return sql;
}
