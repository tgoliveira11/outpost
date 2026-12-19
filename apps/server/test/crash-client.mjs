import pg from "pg";
import { accept } from "../src/commands.ts";

// Run only as a child against the temporary fixture. Exit without graceful cleanup.
process.once("message", async ({ root, key, command, grant, committed }) => {
  if (!root.startsWith("/") || !/\/op-g1-[a-zA-Z0-9]+$/.test(root)) throw new Error("invalid fixture");
  const client = new pg.Client({ host: root, port: 5432, user: "ingress", database: "postgres", ssl: false });
  await client.connect();
  const pool = { async connect() {
    return {
      async query(sql, args) {
        if (sql !== "COMMIT") return client.query(sql, args);
        if (committed) await client.query(sql);
        process.exit(73);
      },
      release() { client.end(); },
    };
  } };
  await accept(pool, { current: "1", get: () => key }, { ...grant, permits: () => true }, command);
});
