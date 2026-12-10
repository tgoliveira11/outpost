import { INBOX_RECIPIENT } from "./catalog.mjs";
import { openDatabase, facadeFor } from "./wiring.mjs";

const { pool, db } = openDatabase();
const result = await facadeFor(db, "open").readInbox({ recipientRef: process.argv[2] ?? INBOX_RECIPIENT });
const safe = {
  state: result.state,
  count: result.state === "allow" ? result.messages.length : 0,
  bodies: result.state === "allow" ? result.messages.map((message) => message.body) : [],
};
console.log(JSON.stringify(safe));
await pool.end();
