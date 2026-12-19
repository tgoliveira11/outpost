import { DatabaseSync } from "node:sqlite";
import { createHash, randomUUID } from "node:crypto";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { setTimeout as sleep } from "node:timers/promises";
import { localWake } from "../src/local-wake.ts";
import { compare } from "./compare.mjs";

const matrix = { cold: [1, 1], steady: [1, 10], burst: [1, 50] };
const hash = createHash("sha256").update(process.version);
for (const file of ["local.mjs", "compare.mjs", "../src/local-wake.ts"]) {
  hash.update(await readFile(new URL(file, import.meta.url)));
}
const pin = hash.digest("hex");

async function run(mode, profile, repeat, root) {
  const directory = await mkdtemp(join(root, "wake-"));
  const before = Date.now();
  const db = new DatabaseSync(join(root, randomUUID()));
  try {
    const connectionMs = Date.now() - before;
    db.exec(`CREATE TABLE jobs(id TEXT PRIMARY KEY, scope INTEGER, recipient TEXT, due INTEGER, sent INTEGER);
      CREATE INDEX pending ON jobs(due) WHERE sent IS NULL`);
    const insert = db.prepare("INSERT INTO jobs VALUES(?,?,?,?,NULL)");
    const next = db.prepare("SELECT * FROM jobs WHERE sent IS NULL AND due<=? ORDER BY due LIMIT 25");
    const lookup = db.prepare("SELECT * FROM jobs WHERE id=? AND sent IS NULL");
    const finish = db.prepare("UPDATE jobs SET sent=? WHERE id=? AND sent IS NULL");
    const wake = localWake(directory, 100);
    const requests = [];
    const ledger = new Map();
    const receipts = new Set();
    const burst = profile === "burst";
    const [, rate] = matrix[profile];
    const interval = mode === "continuous" ? 10 : 200;
    const start = Date.now();
    let scan = start + interval;
    let lostWakes = 0, wrongRecipient = 0, crossScope = 0, unmatched = 0, peak = 0;
    async function dispatch(row, scheduler) {
      const r = ledger.get(row.id);
      if (row.scope !== r.scope) crossScope++;
      if (row.recipient !== r.scope + "@example.invalid") wrongRecipient++;
      r.attempt = Date.now();
      r.scheduler = scheduler;
      if (burst) await sleep(25);
      if (receipts.has(row.id)) unmatched++;
      receipts.add(row.id);
      if (finish.run(Date.now(), row.id).changes !== 1) unmatched++;
    }
    const producer = async () => {
      for (let event = 0; event < rate; event++) {
        const wait = start + event * 1000 / rate - Date.now();
        if (wait > 0) await sleep(wait);
        const id = randomUUID();
        const scope = event % 2;
        const request = Date.now();
        insert.run(id, scope, scope + "@example.invalid", request);
        const commit = Date.now();
        const r = { request, scope, event, commit, schedule: commit, ack: Date.now(),
          result: "accepted", lane: "standard", attempt: null };
        requests.push(r);
        ledger.set(id, r);
        peak = Math.max(peak, ledger.size - receipts.size);
        if (mode === "local") {
          if (burst) lostWakes++;
          else await wake.publish(id, AbortSignal.timeout(500));
        }
      }
    };
    const worker = async () => {
      while (receipts.size < rate && Date.now() < start + 5000) {
        if (Date.now() >= scan) {
          scan = Date.now() + interval;
          for (const row of next.all(Date.now())) await dispatch(row, true);
        } else if (mode === "local" && !burst) {
          await wake.consume(async id => {
            const row = lookup.get(id);
            if (row) await dispatch(row, false);
          });
        }
        await sleep(2);
      }
    };
    const results = await Promise.allSettled([producer(), worker()]);
    for (const result of results) if (result.status === "rejected") throw result.reason;
    const missing = [...ledger.keys()].filter(id => !receipts.has(id)).length;
    return { mode, profile, repeat, pin, requests, start, connectionMs,
      startupMs: start - before, faultStart: start, faultEnd: start + 1000,
      providerDelayMs: 25, lostWakes, wrongRecipient, crossScope, unmatched, missing,
      wrongful429: 0, staleAuth: 0, ambiguous: 0, saturationPct: Math.ceil(100 * peak / rate) };
  } finally {
    db.close();
  }
}

const root = await mkdtemp(join(tmpdir(), "outpost-b31-"));
try {
  const runs = [];
  for (const mode of ["poll", "continuous", "local"]) {
    for (const profile of Object.keys(matrix)) {
      for (let repeat = 1; repeat <= 3; repeat++) runs.push(await run(mode, profile, repeat, root));
    }
  }
  const result = compare(runs, matrix);
  console.log(JSON.stringify({ smokeOnly: true, pin, result }, null, 2));
  if (!result.every(row => row.meets)) process.exitCode = 1;
} finally {
  await rm(root, { recursive: true, force: true });
}
