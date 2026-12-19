# D08 · Public product experience

[Delivery status](DELIVERY-STATUS.md) records G0 approval, G1 test results, the packed HTTP exception and the first B39 slice.

## Observed 2026-12-19

The verified public surface is a portfolio card, linked repository and npm package. The card uses a bordered list item, heading link with visible focus styling, MIT label and a short description covering persistence, enqueue deduplication, providers and lifecycle. The link returned 200. The portfolio response includes title, description, canonical and SoftwareSourceCode structured data. Its sitemap includes the collection, and robots permits public crawling. It does not give Outpost its own deployment guide, demo or version matrix. Source and domain coordinates are retained separately.

**Owner decision** · Create a new public showcase on Vercel at https://outpost.tgoliveira11.tech. The portfolio card remains independent. The new site is planned. No project, DNS change, production deployment, screenshot or Lighthouse result is asserted.

## Proposed navigation and copy

Paths are logical, relative to the confirmed site root. Each page carries mode, minimum tested version, status text, review date and a pinned reference from the [feature matrix](FEATURE-MATRIX.md). Display shipped, experimental and planned in text as well as color. Show planned content only under roadmap, with no installation CTA. An accessible mode switch preserves the current task when possible.

| Train / page | User task, content and evidence gate |
|---|---|
| 0.1 / and /start | “Queue transactional email in PostgreSQL. Track what happens next.” Diagram from business transaction to provider, separate acceptance and delivery states. “Try a local send” opens a synthetic transcript. Pin npm 2.1.1, Node, optional peers, DB migrations and Next.js worker setup. Validate in clean install. |
| 0.1 /reliability and /providers | “A retry can call the provider again.” Timeline for schedule, SKIP LOCKED, lease expiry, retry, DLQ replay, suppression and early or duplicated webhooks. Contrast Resend and SMTP acceptance with assertions from provider tests. |
| 0.1 /security and /operations | Show plain default and clear columns first, then AES, RSA, ML-KEM runtime and restore limits, HMAC, audit, retention, host admin UI, OTel opt-in. Link security reporting policy. Require synthetic screenshot review. |
| 0.1 /agents and /templates | Show two stdio tools and host-resolved references, sealed inbox and expiry. Explain local raw rendering, numeric versions and escaping limits. Reproduce private protocol tests from checkout and local template output. |
| 0.1 /reference and /community | Export and HTTP index including optional peers, error semantics, FAQ, unsupported cases, license, contribution, security, releases, changelog, roadmap and actual release status. Test all links. |
| 0.2–0.5 /modes and /deploy | Parallel diagrams for local transaction and remote relay. Choose embedded for colocated transactions, Server for shared operations after release. Compare blast radius, auth boundaries, quotas, priority, routing and operational requirements. Add identity scopes, threat model, SDK fetch and SDK deployment matrix only when corresponding tests pass. |
| 0.6–0.8 /templates/registry and /workers | Locale, schema, immutable digest, CI before deployment, rollback, queue wake-up loss and recovery. Test a missing version and a failed notification. |
| 0.9 /agents/remote and /integration | Show approval before enqueue and policy refusal, SDK-independent client examples, Secure Auth adapter, isolated Server recovery and rollback on synthetic traces. |
| 1.0 /self-host and /examples | Docker quickstart using released image, config, backup, recovery and limitations. Test from clean host with fake transport. Link both modes to support matrix and redacted integration walkthroughs. |

Recommended immediate replacement for the [README claim](../../../README.md#L19-L25) after approval: “Outpost persists email before dispatch. Use the same database transaction for the business change and its outbox row. A lost lease can cause a second provider call. Audit completeness depends on the storage adapter.” Do not silently edit existing copy during discovery.

## Demonstration and release tests

Use a static, server-rendered narrative with one primary action, lifecycle rail, keyboard-accessible stepper and equivalent text table. At small widths stack lanes in reading order. Respect reduced motion. Pair dark and light screenshots with captions. Generate fixtures offline with FakeEmailProvider and reserved example.com recipients. Show queued → sent, simulated webhook → delivered, permanent failure → failed, and separate pending approval. Build preview from fixed escaped variables. No arbitrary input, outbound send route, production imports, external fetch from demo, API key, internal console or real addresses. Deny network in demo tests and inspect bundles and screenshots for secrets. Label synthetic outcomes explicitly.

- WEB-1 build clean twice with pinned release. Run snippets against installed package and fail for unknown exports, unversioned or unsupported claims, dead internal links, unresolved anchors or incorrect redirect targets. Verify 200 for external destinations with bounded retries and review transient failures.
- WEB-2 crawl indexable pages for one unique title, summary, canonical resolving to itself, sitemap parity, robots eligibility, accurate JSON-LD and answer-first headings. Verify machine-readable summaries cite the same version and exclude previews.
- WEB-3 archive approved screenshots at 360, 768 and 1440 px. Check reflow at 320 CSS px, keyboard, focus, zoom, contrast, screen reader labels and reduced motion. Target WCAG 2.2 AA, zero serious/critical automated findings and zero unresolved manual blockers.
- WEB-4 median of five cold mobile Lighthouse runs on pinned runner ≥90 performance, ≥95 SEO and accessibility. Field targets p75 LCP ≤2.5 s, INP ≤200 ms, CLS ≤0.1 over 28 days when sampled sufficiently. Initial compressed JS ≤150 KiB per route, no dynamic demo compute, no production service dependencies. Fail regressions beyond budget. Archive reports and note missing field data.
- WEB-5 exercise rollback to the previous static artifact and confirm restored canonical, deep links and release labels. Follow [release synchronization](RELEASE-SYNC-SPEC.md).

Hosting follow-up • Inspecting both pages of the selected team's Vercel alias inventory (164 entries) found only branch preview matches for the product name. No matching dedicated non-branch alias. An alias without the product name could still serve the site.

## B39 · New Vercel site

Proposed source root apps/showcase/ in this repository with an independent build and Vercel project. Keep it outside the npm tarball and the Server runtime. The hostname is reserved in the design for public documentation. No admin, MCP or email endpoint belongs on it.

1. After approval, build the standalone pages first. Mark unreleased Server capabilities as planned. Validate the static build against the published package and run WEB-1 through WEB-4 on an isolated preview.
2. Use English for all text, alt text, examples and metadata. Set canonical URLs and sitemap entries to https://outpost.tgoliveira11.tech, prevent preview indexing and check links, redirects and TLS. Verify the intended hostname and DNS ownership before any separately authorized binding. Preserve existing application aliases.
3. Require explicit approval for production promotion. Check homepage, quickstarts, sitemap and an intentional 404 after publication. Roll back to the last reviewed artifact on failure. For the first publication, withdraw only the new site under operator approval if no prior build exists. Record release SHA and verification in the repository.
