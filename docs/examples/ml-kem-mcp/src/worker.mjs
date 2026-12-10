import { openDatabase, workerOutpost } from "./wiring.mjs";

const mode = process.argv[2];
const { pool, db } = openDatabase();
const outpost = workerOutpost(db);
const report = mode === "retain" ? await outpost.tickRetention() : await outpost.tickSend();
console.log(JSON.stringify(report));
await pool.end();
