// Offline evaluation. Only a trusted fixture supplies the reviewed evidence.
const product = "@tgoliveira/outpost";
const destination = "apps/showcase/content/standalone.json";
const canonical = "https://outpost.tgoliveira11.tech/start";
const checks = ["WEB-1", "WEB-2", "WEB-3", "WEB-4", "WEB-5"];

export function simulation(review) {
  const evidence = structuredClone(review);
  const drafts = new Map();
  const reports = new Map();
  const run = (event, { writer = false, manual = false } = {}) => {
    if (event.bot || !(event.trigger === "published" || (manual === true && event.trigger === "manual")))
      return "ignored";
    const { version, digest, sha } = evidence;
    if (evidence.verified !== true || !/^\d+\.\d+\.\d+$/.test(version) ||
        !/^[a-f0-9]{64}$/.test(digest) || !/^[a-f0-9]{40}$/.test(sha) ||
        event.product !== product || event.version !== version ||
        event.tag !== "v" + version || event.digest !== digest || event.sha !== sha)
      return "unverified";
    if (event.path !== destination || evidence.treeMode !== "100644" ||
        evidence.parentsAreDirectories !== true) return "denied path";
    if (!Array.isArray(evidence.exports) || !evidence.exports.includes("createOutpost") || evidence.examplePassed !== true)
      return "stale snippet";
    if (event.claim !== "createOutpost") return "unsupported claim";
    if (evidence.canonical !== canonical || evidence.noindex !== true || evidence.isolated !== true ||
        checks.some(id => evidence.web?.[id] !== "pass")) return "blocked preview";

    // No changelog, issue text or agent-generated patch enters this renderer.
    const key = JSON.stringify([product, version, digest]);
    const claim = { feature: "createOutpost", mode: "standalone", version,
      source: sha + ":src/create-outpost.ts", digest, canonical };
    const report = { key, checks, requires: ["factual review", "security review", "owner approval"],
      changes: [{ path: destination, before: evidence.previous, after: claim }] };
    if (!reports.has(key)) reports.set(key, report);
    if (writer !== true) return "report only";
    if (drafts.has(key)) return "duplicate";
    drafts.set(key, report);
    return "draft";
  };
  return { run, snapshot: () => structuredClone({ reports: [...reports.values()],
    drafts: [...drafts.values()] }) };
}
