// The composition root supplies independent NOINHERIT pools. Never accept a role from a request.
export interface Connection {
  query(text: string, values?: unknown[]): Promise<{
    rows: Record<string, unknown>[];
    rowCount: number | null;
  }>;
  release(destroy?: boolean): void;
}

export interface Pool {
  connect(): Promise<Connection>;
}

const roles = {
  api: "SET LOCAL ROLE op_api",
  mapper: "SET LOCAL ROLE op_mapper",
  callback: "SET LOCAL ROLE op_callback",
  worker: "SET LOCAL ROLE op_worker",
  admin: "SET LOCAL ROLE op_admin",
  retention: "SET LOCAL ROLE op_retention",
  scheduler: "SET LOCAL ROLE op_scheduler",
};

export type Identity = Readonly<{ namespace: string; actor: string; recipient?: string }>;

export async function bind(db: Connection, role: keyof typeof roles, identity?: Identity) {
  if (role !== "mapper" && role !== "scheduler" &&
      (!identity?.namespace.trim() || !identity.actor.trim())) throw new Error("missing binding");
  await db.query(roles[role]);
  await db.query(
    `SELECT set_config('op.namespace_id',$1,true),
            set_config('op.actor',$2,true), set_config('op.recipient',$3,true)`,
    [identity?.namespace ?? "", identity?.actor ?? "", identity?.recipient ?? ""],
  );
}

export async function transaction<T>(
  pool: Pool, role: keyof typeof roles, identity: Identity | undefined,
  action: (db: Connection) => Promise<T>,
): Promise<T> {
  const db = await pool.connect();
  let destroy = false;
  try {
    await db.query("BEGIN ISOLATION LEVEL READ COMMITTED");
    await bind(db, role, identity);
    const result = await action(db);
    await db.query("COMMIT");
    return result;
  } catch (error) {
    try { await db.query("ROLLBACK"); } catch { destroy = true; }
    throw error;
  } finally {
    db.release(destroy);
  }
}
