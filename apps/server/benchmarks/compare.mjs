import { readFileSync } from "node:fs";
import { pathToFileURL } from "node:url";

const profiles = { cold: [1, 1], steady: [1800, 10], burst: [60, 50] };
const modes = ["poll", "continuous", "vercel", "cloudflare", "sqs", "local"];
function check(value) {
  if (!value) throw new Error("Incomplete or inconsistent benchmark evidence");
}
function count(value) {
  check(Number.isSafeInteger(value) && value >= 0);
  return value;
}
function stats(samples) {
  if (!samples.length) return null;
  samples.sort((a, b) => a - b);
  const rank = p => samples[Math.ceil(samples.length * p / 100) - 1];
  return { p50: rank(50), p95: rank(95), p99: rank(99), max: samples.at(-1) };
}

function measure(run, profile, mode, matrix) {
  const [seconds, rate] = matrix[profile];
  check(Array.isArray(run.requests) && run.requests.length === seconds * rate);
  const buckets = Array(seconds).fill(0);
  const groups = new Map();
  const start = count(run.start);
  check(start > 0);
  let errors = 0, throttled = 0, committed = 0, acknowledged = 0, pending = 0, recovered = 0;
  let last = start;
  const accepted = new Set();
  const mix = [];
  let affected = 0;
  if (profile === "burst") {
    check(count(run.faultStart) >= start && run.faultStart < count(run.faultEnd)
      && run.faultEnd <= start + seconds * 1000 && count(run.providerDelayMs) > 0);
    if (modes.indexOf(mode) >= 2) check(count(run.lostWakes) > 0);
  }
  for (const r of run.requests) {
    const bucket = Math.floor((count(r.request) - start) / 1000);
    check(bucket >= 0 && bucket < seconds);
    buckets[bucket]++;
    check(["auth", "standard"].includes(r.lane));
    const key = count(r.scope) + "/" + r.lane;
    mix.push(bucket + "/" + key);
    if (!groups.has(key)) groups.set(key, { ack: [], wait: [], requests: 0 });
    const group = groups.get(key);
    group.requests++;
    check(["accepted", "error", "429"].includes(r.result));
    if (r.result === "429") throttled++;
    if (r.result === "error") errors++;
    if (r.commit === null) {
      check(r.result !== "accepted" && r.attempt === null);
      continue;
    }
    check(count(r.commit) >= r.request && r.result !== "429");
    check(!accepted.has(count(r.event)));
    accepted.add(r.event);
    committed++;
    if (r.result === "accepted") {
      check(count(r.ack) >= r.commit);
      acknowledged++;
      group.ack.push(r.ack - r.request);
    }
    const due = Math.max(r.commit, count(r.schedule));
    if (r.attempt === null) {
      pending++;
      continue;
    }
    check(count(r.attempt) >= due);
    group.wait.push(r.attempt - due);
    last = Math.max(last, r.attempt);
    if (profile === "burst" && due >= run.faultStart && due < run.faultEnd) {
      affected++;
      if (r.scheduler === true) recovered++;
    }
  }
  check(buckets.every(n => n === rate));
  const lanes = Array.from(groups, ([key, g]) => {
    const ackMs = stats(g.ack), queueMs = stats(g.wait);
    const limit = key.endsWith("/auth") ? 15000 : 75000;
    const meets = !!ackMs && !!queueMs && queueMs.p95 <= limit &&
      (profile === "cold" ? ackMs.p95 <= 1500 : ackMs.p50 <= 100 && ackMs.p95 <= 300);
    return { scope: Number(key.split("/")[0]), lane: key.split("/")[1], requests: g.requests, accepted: g.ack.length,
      attempts: g.wait.length, ackMs, queueMs, meets };
  });
  const issues = {};
  for (const field of ["wrongRecipient", "crossScope", "staleAuth", "missing",
    "ambiguous", "unmatched", "wrongful429"]) issues[field] = count(run[field]);
  check(issues.wrongful429 <= throttled);
  const saturationPct = count(run.saturationPct);
  check(saturationPct <= 100);
  const recoveryMs = profile === "burst" && !pending && recovered
    ? Math.max(0, last - run.faultEnd) : null;
  const coverage = profile === "cold" || (new Set(lanes.map(l => l.scope)).size >= 2 &&
    new Set(lanes.map(l => l.lane)).size === 2);
  const meets = (matrix !== profiles || coverage) && !pending && !errors && !throttled && lanes.every(l => l.meets)
    && (profile !== "burst" || (recovered > 0 && recovered === affected)) && Object.values(issues).every(n => !n);
  return { mix: mix.sort().join(","), report: { meets, coverage, lanes, issues, errors, throttled,
    committed, pending, saturationPct, affected, recovered, recoveryMs,
    ...(profile === "burst" && { providerDelayMs: run.providerDelayMs, lostWakes: count(run.lostWakes) }),
    acceptedPerSecond: profile === "cold" ? null : acknowledged / seconds,
    dispatchP95Ms: stats(Array.from(groups.values()).flatMap(g => g.wait))?.p95 ?? null,
    ...(profile === "cold" && { connectionMs: count(run.connectionMs), startupMs: count(run.startupMs) }) } };
}

export function compare(runs, matrix = profiles) {
  check(Array.isArray(runs));
  const selected = new Set(runs.map(r => r.mode));
  check(selected.has("poll") && selected.has("continuous"));
  const seen = new Set();
  for (const r of runs) {
    check(modes.includes(r.mode) && Object.hasOwn(profiles, r.profile)
      && [1, 2, 3].includes(r.repeat) && !seen.has(r.start));
    seen.add(r.start);
    check(typeof r.pin === "string" && /^[a-f0-9]{64}$/.test(r.pin) && r.pin === runs[0].pin);
  }
  const comparison = [];
  for (const profile of Object.keys(profiles)) {
    let expected;
    for (const mode of selected) {
      const group = runs.filter(r => r.profile === profile && r.mode === mode)
        .sort((a, b) => a.repeat - b.repeat);
      check(group.length === 3 && group.every((r, i) => r.repeat === i + 1));
      const repeats = group.map(r => {
        const { mix, report } = measure(r, profile, mode, matrix);
        expected ??= mix;
        check(expected === mix);
        return report;
      });
      const values = repeats.map(r => r.dispatchP95Ms);
      const spreadMs = values.includes(null) ? null : Math.max(...values) - Math.min(...values);
      comparison.push({ profile, mode, meets: repeats.every(r => r.meets), spreadMs, repeats });
    }
  }
  return comparison;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  try {
    const result = compare(JSON.parse(readFileSync(0, "utf8")));
    console.log(JSON.stringify(result, null, 2));
    if (!result.every(row => row.meets)) process.exitCode = 1;
  } catch {
    console.error("Invalid or incomplete benchmark evidence");
    process.exitCode = 2;
  }
}
