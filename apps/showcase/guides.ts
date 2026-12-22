export const github = 'https://github.com/tgoliveira11/outpost'
export const versions = { standalone: "2.1.1", server: "1.0.0-rc.2", mcp: "1.0.0" } as const
export const standaloneRelease = github + "/releases/tag/v" + versions.standalone
export const serverRelease = github + "/releases/tag/server-v" + versions.server
export const launchSlug = "outpost-server-" + versions.server.replaceAll(".", "-")
export const tag = github + '/blob/v' + versions.standalone + '/'
export const npm = 'https://registry.npmjs.org/@tgoliveira/outpost/' + versions.standalone
const doc = (slug: string, title: string) => `<a href="${tag}docs/${slug}.md">${title} ↗</a>`
export const mcpRegistry = "https://registry.modelcontextprotocol.io/v0.1/servers/io.github.tgoliveira11%2Foutpost-mcp/versions/" + versions.mcp
export const mcpScan = "https://mcprush.com/thiago-goulart-de-oliveira/outpost-mcp"
export const mcpPackage = "https://www.npmjs.com/package/@tgoliveira/outpost-mcp/v/" + versions.mcp
export const origin = "https://outpost.tgoliveira11.tech"
export const example = `import { createOutpost } from "@tgoliveira/outpost";
import { FakeEmailProvider, inMemoryRepositories }
  from "@tgoliveira/outpost/testing";

const client = createOutpost({
  repositories: inMemoryRepositories(),
  providers: [new FakeEmailProvider()],
  recipientHmacKey: "local-test-example-only",
});
await client.send({
  idempotencyKey: "receipt-order-42",
  to: "customer@example.com",
  subject: "Order received",
  html: "Thanks for your order.",
});
console.log(await client.tickSend());`
export const pages = {
  start: ['Quickstart', 'Queue your first email', 'Install Outpost and connect PostgreSQL and a worker.',
  `<h2>Install the standalone release</h2><pre>npm install @tgoliveira/outpost@2.1.1</pre>
  <h2>Try a local dispatch</h2><p>Use Node.js ≥18.17. Save this as receipt.mjs and run node receipt.mjs. The test provider accepts one message in memory. No email leaves your machine.</p><pre><code>${example}</code></pre>
  <h2>Connect PostgreSQL</h2><p>Use a stable recipient HMAC key from your secret manager. Select <a href="/security">encryption</a> before storing sensitive content.</p>
  <p>Install drizzle-orm ≥0.45.2 and your database driver. Generate and apply migrations from outpostSchema before traffic. For an existing installation, check the webhook identity and agent action migrations in the ${doc('database','database guide')}.</p>
  <p>Inside your business transaction, pass createDrizzleSendScope(tx) to sendWithin as the second argument. A rollback then removes the order and receipt together.</p>
  <h2>Run the worker</h2><p>Start outpost.send_worker.start() in a long-running process or call outpost.tickSend() from a protected scheduled job. In Next.js App Router use the Node.js runtime and bind OutpostRouter to your routes. Keep the raw webhook body intact.</p>
  <p>${doc('getting-started','Production wiring')} · ${doc('nextjs','Next.js handlers')}</p>`],
  reliability: ['Reliability','A retry can call the provider again','Use the same idempotency key for each retry of the same business event. This deduplicates enqueue.',
  `<h2>From schedule to dispatch</h2><ol>
  <li>Workers wait until scheduledFor. PostgreSQL locks due rows with FOR UPDATE SKIP LOCKED.</li>
  <li>The worker checks suppression by recipient HMAC before decrypting. Local rate budgets apply before dispatch.</li>
  <li>A sending lease expires after five minutes by default. A second worker can reclaim the row and call the provider again. Set the lease longer than a real dispatch.</li>
  <li>Transient failures retry with jitter. Permanent failures go straight to the dead-letter queue. Investigate the provider outcome before replaying a failed row.</li></ol>
  <h2>When events arrive early</h2><p>An early lifecycle event can be reconciled once the provider ID is stored. A repeated provider event does not repeat the transition. A hard bounce or complaint adds a suppression.</p>${doc('workers','Worker configuration')}`],
  providers: ['Providers','Acceptance and delivery are separate','Choose Resend for lifecycle webhooks or SMTP when provider acceptance is enough.',
  `<h2>Resend</h2><p>Outpost passes the message ID as Idempotency-Key. Verify signed webhooks with your webhook secret. Lifecycle events outside a five-minute clock window are rejected. Delivery, bounce and complaint events update state.</p>
  <h2>SMTP</h2><p>Install nodemailer ≥9.0.1. Set secure to true for authenticated SMTP. Acceptance ends at sent. SMTP has no provider idempotency key here, so a lost lease can duplicate delivery. A permanent rejection fails without suppressing the recipient.</p>`],
  security: ['Security','Plain storage is the default','The default envelope is base64. Subject, metadata, last error, idempotency key and recipient HMAC remain visible even with encryption.',
  `<h2>Protect the recipient and body</h2><p>Choose AES with a 32-byte symmetric key, or hybrid RSA to separate public sealing from private opening. Keep a separate, stable HMAC key for suppression lookups.</p>
  <p>Opt-in ML-KEM-768 requires native encapsulation and decapsulation in Node.js ≥24.7. Migrate existing seals explicitly in pages with the appropriate legacy readers. Back up keys separately and stop dispatch during migration.</p>
  <h2>Restore limits</h2><p>A restored backup can bring back older envelopes. Keep the corresponding readers available for recovery. Your provider still receives readable email.</p>${doc('security','Security guide')} · <a href="${tag}SECURITY.md">Report a security issue ↗</a>`],
  operations: ['Operations','Run dispatch and retention separately','Monitor queued rows, expired leases and failures. Audit completeness depends on the storage adapter.',
  `<h2>Control access</h2><p>Your host must enforce requireAdmin on admin routes. The React UI shows queue, configuration, observability and audit views. Stored configuration overrides do not automatically update running workers.</p>
  <h2>Set retention</h2><p>Schedule tickRetention(). Default outbox redaction removes sensitive content from eligible terminal rows after the webhook window. Older webhook rows are deleted. Check backups separately.</p>
  <h2>Connect telemetry</h2><p>Telemetry defaults to a no-op. Install @opentelemetry/api ^1.9.0 to opt in.</p>${doc('observability','Observability')} · ${doc('admin','Admin setup')}`],
  agents: ['Agents','Keep agent actions inside a trusted host','The optional stdio launcher exposes two tools. The host resolves references and controls tenant, recipient and content.',
  `<h2>Install the local Server client</h2><p>Outpost MCP v1.0.0 · <a rel="noopener noreferrer" href="${mcpRegistry}">Official MCP Registry ↗</a> · <a rel="noopener noreferrer" href="${mcpPackage}">npm ↗</a> · <a rel="noopener noreferrer" href="${mcpScan}">Security scan · Grade A by mcprush ↗</a></p>
  <p>Use Node.js 26 or newer with a trusted host. Configure the launch command as <code>npx</code> with arguments <code>-y</code> and <code>@tgoliveira/outpost-mcp@1.0.0</code>. Installation requires a separately provisioned project for sending.</p>
  <p>Supply <code>OUTPOST_MCP_KEY</code> and <code>OUTPOST_MCP_RECIPIENT</code> from host secret storage. Run <code>tools/list</code> to confirm the single tool <code>outpost_send_message</code> without sending email.</p>
  <h2>Approve a message</h2><p>The dedicated project mail client runs locally over stdio. The host must require human approval on every invocation. It supplies a Secure Auth machine key from secret storage and limits delivery to the verified owner. The agent provides a stable event key, subject, approved text and expiry. The Server applies the sender policy and renders the HTML. A receipt confirms admission or a duplicate. Check provider events for delivery.</p><p>The project client is separate from the two Standalone tools below. Neither requires exposing a public MCP endpoint.</p>
  <h2>Request and inspect</h2><p>Install @modelcontextprotocol/server 2.4.0 with Node.js ≥20. Launch outpost-agent-mcp with an absolute --host-module path. Use outpost_request_action to request an action and outpost_action_status to inspect it.</p>
  <h2>Read a sealed inbox</h2><p>Inbox writes require authenticated encryption. Keep the opening key on the authorized reader. Bodies expire after 30 days by default, even before the retention job redacts them.</p>${doc('api','Agent API')}`],
  templates: ['Templates','Render a versioned receipt','Register local templates in InMemoryTemplateRenderer. Supply a numeric version or use the highest registered version.',
  `<h2>Interpolation</h2><p>HTML interpolation escapes text. Subject and plain-text interpolation do not HTML-escape values. Validate URLs separately. Keep template markup trusted.</p>${doc('configuration','Configuration')}`],
  reference: ['Reference','Choose a package entry point','Core requires Node.js ≥18.17. Install optional peers only for the features you use.',
  `<h2>Package exports</h2><p>Import createOutpost from @tgoliveira/outpost. Append these paths for integrations.</p>
  <ul><li>/adapters · providers and encryption</li><li>/drizzle · PostgreSQL repositories</li><li>/next · HTTP handlers for Next.js ≥14</li><li>/workers · dispatch and retention</li><li>/testing · test doubles</li><li>/admin · host-protected routes</li><li>/react, /react/client and /styles.css · admin UI with React and React DOM ≥18</li><li>/agent-mcp · opt-in stdio</li></ul>
  <h2>HTTP routes</h2><p>Use a scoped Bearer token or x-outpost-key except for signed webhooks.</p>
  <pre>GET POST   /messages
GET        /messages/:id
POST       /messages/:id/replay
POST       /suppressions
GET DELETE /suppressions/:hash
POST       /webhooks/:provider</pre>
  <p>New messages return 202, duplicates return 200. Reject unverified events. Check the HTTP error mapping in your installed build. Signed ignored events can return 200 without a lifecycle transition.</p>${doc('api','API contract')}`],
  community: ['Community','Build with Outpost','This guide covers the shipped standalone npm release 2.1.1 under the MIT license.',
  `<h2>Can I run without a worker?</h2><p>Standalone needs a polling worker or scheduled tick for delivery. The hosted Server wakes its Worker after commit and schedules a separate recovery check.</p><h2>Does a successful send guarantee delivery?</h2><p>No. Enqueue, provider acceptance and delivery are separate. Review <a href="/providers">provider limits</a>.</p>
  <h2>Project links</h2><ul>${[['npm release metadata (JSON)',npm],['Changelog',tag+'CHANGELOG.md'],['License',tag+'LICENSE'],['Contributing',tag+'CONTRIBUTING.md'],['Security reporting',tag+'SECURITY.md'],['Roadmap','/roadmap']].map(([label,url])=>`<li><a href="${url}">${label}</a></li>`).join('')}</ul>`],
  roadmap: ['Server','Operate email across projects',`Outpost Server ${versions.server} starts delivery after commit and schedules a recovery check for each new message. This showcase uses the shared service.`,
  `<h2>Recovery without idle polling</h2><p><a href="${serverRelease}">Outpost Server ${versions.server} release notes ↗</a> cover the deployment requirements, measurements and remaining checks. Existing Standalone installations can stay on their own release cycle.</p>
  <h2 id="admin">Set up a project</h2><ol>
  <li>Create a project with its application origin. Bind a recovered encryption key before enabling traffic.</li>
  <li>Verify the sending domain directly in Resend. In the Server admin, select approved domains, set the default address and decide whether clients may override it.</li>
  <li>Sign in with MFA and issue a project machine key. Capture the secret once and store it in the application’s secret manager. Test the replacement before revoking an old key.</li>
  <li>Start with the owner account. Check sender identity, delivery events and quota before opening delivery to eligible users.</li></ol>
  <h2>Follow a request</h2><p>A backend sends a project key and a stable event identifier to <code>POST /api/v1/messages</code>. The Server checks policy and recipient eligibility, then persists an encrypted message. A 202 response confirms new admission. A matching retry can return the existing receipt with 200.</p>
  <p>The Server cannot commit inside another application’s database transaction. When the business event and delivery intent must commit together, persist the intent locally and forward it using the same key on retry.</p>
  <h2>Dispatch and recovery</h2><p>Before committing a new message, the Server schedules a signed check with Vercel Queues. After commit, it signals the Worker immediately. If the signal is lost, the check can wake the same Worker. Both paths share a database lease. This lets PostgreSQL suspend between requests. The Service Vault checks authorization for each opening. An administrator can revoke Worker access with a passkey.</p>
  <p>If the scheduler cannot confirm the check, the Server rolls back the new message and returns HTTP 503. Retry with the same idempotency key. Keep the old scheduler until recovery is verified and legacy work has drained.</p>
  <p>Review uncertain attempts before resending. A delayed webhook or a lost response can leave a successful send looking incomplete.</p>
  <h2 id="opens">Read the delivery record</h2><p>Signed Resend events distinguish acceptance from delivery. For eligible showcase account emails, the Server adds a single image with a project-specific token. The owner can review first loads with MFA for up to 30 days. The tracking table stores no IP address or browser details. No links are rewritten.</p>
  <p>A mail proxy can fetch the image automatically. Blocking images can hide a real open. Use these events as delivery diagnostics rather than proof of reading.</p>
  <h2>Roadmap</h2><p>Further work includes measuring delivery latency across more traffic and testing recovery under load. The public package remains available for applications that need direct control of storage and dispatch. <a href="/start">Try Standalone →</a></p>`]
} as const
