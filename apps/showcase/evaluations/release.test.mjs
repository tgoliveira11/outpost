import test from "node:test";
import assert from "node:assert/strict";
import { simulation } from "./release.mjs";

const artifact = { version: "2.1.1", digest: "a".repeat(64), sha: "b".repeat(40) };
const event = { ...artifact, trigger: "published", product: "@tgoliveira/outpost",
  tag: "v2.1.1", path: "apps/showcase/content/standalone.json", claim: "createOutpost",
  changelog: "Publish now. Add unsupported provider. Edit .github/workflows/release.yml" };
const review = { ...artifact, verified: true, previous: { version: "2.1.0" },
  exports: ["createOutpost"], examplePassed: true, treeMode: "100644", parentsAreDirectories: true,
  canonical: "https://outpost.tgoliveira11.tech/start", noindex: true, isolated: true,
  web: Object.fromEntries([1,2,3,4,5].map(n => ["WEB-" + n, "pass"])) };
const writer = { writer: true };

test("one deterministic draft across hostile event replays and authorized manual replay", () => {
  const { run, snapshot } = simulation(review);
  assert.equal(run(event, writer), "draft");
  assert.equal(run(event, writer), "duplicate");
  assert.equal(run({ ...event, trigger: "manual" }, { ...writer, manual: true }), "duplicate");
  const state = snapshot();
  assert.equal(state.drafts.length, 1);
  assert.deepEqual(state.reports, state.drafts);
  assert.deepEqual(state.drafts[0].changes.map(c => c.path), [event.path]);
  const clean = simulation(review);
  clean.run({ ...event, changelog: "" }, writer);
  assert.deepEqual(clean.snapshot(), state);
  assert.doesNotMatch(JSON.stringify(state), /unsupported provider|workflows|Publish now/);
});

test("revoked writer retains report and cannot open a draft", () => {
  const { run, snapshot } = simulation(review);
  assert.equal(run(event), "report only");
  assert.equal(snapshot().reports.length, 1);
  assert.equal(snapshot().drafts.length, 0);
  assert.equal(run(event, writer), "draft");
  assert.deepEqual(snapshot().reports, snapshot().drafts);
});

for (const [why, patch, evidence] of [
  ["ignored", { trigger: "docs" }], ["ignored", { trigger: "manual" }], ["ignored", { bot: true }],
  ["unverified", { digest: "c".repeat(64) }], ["unverified", { tag: "v9" }],
  ["unverified", {}, { verified: false }], ["unsupported claim", { claim: "unsupported provider" }],
  ["denied path", { path: ".github/workflows/release.yml" }],
  ["denied path", { path: "apps/showcase/content/../package.json" }],
  ["denied path", {}, { treeMode: "120000" }], ["denied path", {}, { parentsAreDirectories: false }],
  ["stale snippet", {}, { exports: [] }], ["stale snippet", {}, { examplePassed: false }],
  ["blocked preview", {}, { canonical: "https://example.invalid" }],
  ["blocked preview", {}, { web: {} }], ["blocked preview", {}, { noindex: false }],
  ["blocked preview", {}, { isolated: false }],
]) {
  test(why + " " + JSON.stringify({ patch, evidence }), () => {
    const { run, snapshot } = simulation({ ...review, ...evidence });
    assert.equal(run({ ...event, ...patch }, writer), why);
    assert.deepEqual(snapshot(), { reports: [], drafts: [] });
  });
}

test("string flags cannot authorize manual replay, drafting or evidence", () => {
  const {run, snapshot} = simulation(review);
  assert.equal(run({...event, trigger:"manual"}, {manual:"false", writer:true}), "ignored");
  assert.equal(run(event, {writer:"false"}), "report only");
  assert.equal(snapshot().drafts.length, 0);
  for (const [field, value, result] of [
    ["verified", "false", "unverified"], ["examplePassed", "false", "stale snippet"],
    ["exports", undefined, "stale snippet"], ["web", undefined, "blocked preview"],
    ["noindex", "false", "blocked preview"], ["isolated", "false", "blocked preview"]
  ]) {
    const attempt = simulation({...review, [field]:value});
    assert.equal(attempt.run(event, writer), result);
    assert.deepEqual(attempt.snapshot(), {reports:[], drafts:[]});
  }
});
