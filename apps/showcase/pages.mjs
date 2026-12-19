import { readFileSync } from 'node:fs'
import { paths, preview } from './fixtures.mjs'

export const github = 'https://github.com/tgoliveira11/outpost'
export const tag = github + '/blob/v2.1.1/'
export const npm = 'https://registry.npmjs.org/@tgoliveira/outpost/2.1.1'
const escape = text => text.replaceAll('&','&amp;').replaceAll('<','&lt;')
const sample = readFileSync(new URL('./sample.mjs', import.meta.url),'utf8').split('export {')[0].trim()
const doc = (slug, title) => `<a href="${tag}docs/${slug}.md">${title} ↗</a>`
const events = {
  queued: 'Outpost stores the receipt. No provider call yet.',
  sent: 'The fake provider accepts the email. Delivery is still unknown.',
  delivered: 'A simulated webhook confirms delivery.',
  failed: 'A permanent rejection sends the message to the dead-letter queue.'
}
const scenarios = ['Delivery', 'Permanent failure']
const home = `
<section class="hero">
  <div><small><i></i> Transactional outbox for Node.js</small>
  <h1>Queue email in PostgreSQL.<br><em>Track what happens next.</em></h1>
  <p>Outpost persists transactional email alongside your business data. A worker handles retries. Provider webhooks track delivery.</p>
  <div class="actions"><a class="button" href="#demo">Try a local send <span>↓</span></a><a href="/start/">Read the docs →</a></div></div>
  <figure><img src="/stack.svg" width="520" height="428" alt="An envelope above a worker and its persistent outbox"></figure>
</section>
<ol class="rail">
  <li>Business transaction<b>Save the order</b></li>
  <li>PostgreSQL<b>Queue its receipt</b></li>
  <li>Worker<b>Claim a due row</b></li>
  <li>Provider<b>Accept the email</b></li>
</ol>
<section id="demo">
  <div><small><i></i> Synthetic demo</small><h2>Follow a receipt</h2>
  <p>Step through a local run with FakeEmailProvider. No email is sent.</p>
  <div id="controls" hidden><label for="scenario">Scenario</label>
  <select id="scenario">${scenarios.map((name,n)=>`<option value="path${n}">${name}</option>`).join('')}</select>
  <button id="next" class="button">Next step →</button>
  <p role="status" id="result"></p></div></div>
  <div><table id="trace"><caption>alex@example.com · Synthetic transcript</caption>
  ${paths.map((steps,n)=>`<tbody id="path${n}"><tr class="group"><th colspan="2">${scenarios[n]} · Receipt #${1042+n}</th></tr>${steps.map(step=>`<tr><th scope="row">${step}</th><td>${events[step]}</td></tr>`).join('')}</tbody>`).join('')}</table></div>
</section>`
export const pages = {
  '': ['Home', 'Transactional email for PostgreSQL', 'Queue transactional email in PostgreSQL with Outpost for Node.js. Trace provider acceptance, delivery and failure in an offline demo.', home],
  start: ['Quickstart', 'Queue your first email', 'Run an in-memory example with Node.js 20, then connect PostgreSQL and a worker.',
  `<h2>Run a local send</h2><p>Install the pinned release in an empty directory. Save the example as receipt.mjs and run <code>node receipt.mjs</code>. Expect <code>queued sent</code>.</p>
  <pre>npm install @tgoliveira/outpost@2.1.1</pre><pre>${escape(sample)}</pre>
  <h2>Move to PostgreSQL</h2><p>Replace the test repositories and fake provider. Use a stable recipient HMAC key from your secret manager. Select <a href="/security/">encryption</a> before storing sensitive content.</p>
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
  <h2>SMTP</h2><p>Install nodemailer ≥9.0.1. Set secure to true for authenticated SMTP. Acceptance ends at sent. SMTP has no provider idempotency key here, so a lost lease can duplicate delivery. A permanent rejection fails without suppressing the recipient.</p>
  <h2>Local tests</h2><p>Use Mailpit without auth locally or FakeEmailProvider in memory. Fake webhooks are unsigned. Automatic fallback, SES and SendGrid adapters are unsupported.</p>${doc('providers','Provider setup')}`],
  security: ['Security','Plain storage is the default','The default envelope is base64. Subject, metadata, last error, idempotency key and recipient HMAC remain visible even with encryption.',
  `<h2>Protect the recipient and body</h2><p>Choose AES with a 32-byte symmetric key, or hybrid RSA to separate public sealing from private opening. Keep a separate, stable HMAC key for suppression lookups.</p>
  <p>Opt-in ML-KEM-768 requires native encapsulation and decapsulation in Node.js ≥24.7. Migrate existing seals explicitly in pages with the appropriate legacy readers. Back up keys separately and stop dispatch during migration.</p>
  <h2>Restore limits</h2><p>A restored backup can bring back older envelopes. Keep the corresponding readers available for recovery. Your provider still receives readable email.</p>${doc('security','Security guide')} · <a href="${tag}SECURITY.md">Report a security issue ↗</a>`],
  operations: ['Operations','Run dispatch and retention separately','Monitor queued rows, expired leases and failures. Audit completeness depends on the storage adapter.',
  `<h2>Control access</h2><p>Your host must enforce requireAdmin on admin routes. The React UI shows queue, configuration, observability and audit views. Stored configuration overrides do not automatically update running workers.</p>
  <h2>Set retention</h2><p>Schedule tickRetention(). Default outbox redaction removes sensitive content from eligible terminal rows after the webhook window. Older webhook rows are deleted. Check backups separately.</p>
  <h2>Connect telemetry</h2><p>Telemetry defaults to a no-op. Install @opentelemetry/api ^1.9.0 to opt in.</p>${doc('observability','Observability')} · ${doc('admin','Admin setup')}`],
  agents: ['Agents','Keep agent actions inside a trusted host','The optional stdio launcher exposes two tools. The host resolves references and controls tenant, recipient and content.',
  `<h2>Request and inspect</h2><p>Install @modelcontextprotocol/server 2.4.0 with Node.js ≥20. Launch outpost-agent-mcp with an absolute --host-module path. Use outpost_request_action to request an action and outpost_action_status to inspect it.</p>
  <h2>Read a sealed inbox</h2><p>Inbox writes require authenticated encryption. Keep the opening key on the authorized reader. Bodies expire after 30 days by default, even before the retention job redacts them.</p>${doc('api','Agent API')}`],
  templates: ['Templates','Render a versioned receipt','Register local templates in InMemoryTemplateRenderer. Supply a numeric version or use the highest registered version.',
  `<h2>HTML preview</h2><p>The HTML variable in <code>&lt;p&gt;Thanks, {{name}}!&lt;/p&gt;</code> receives the fixed value Alex &amp; Jo. The renderer returns this markup.</p><pre>${escape(preview)}</pre><p>HTML interpolation escapes text. Subject and plain-text interpolation do not HTML-escape values. Validate URLs separately. Keep template markup trusted.</p>${doc('configuration','Configuration')}`],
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
  `<h2>Can I run without a worker?</h2><p>Enqueue works independently. Delivery needs a polling worker or scheduled tick.</p><h2>Does a successful send guarantee delivery?</h2><p>No. Enqueue, provider acceptance and delivery are separate. Review <a href="/providers/">provider limits</a>.</p>
  <h2>Project links</h2><ul>${[['npm release metadata (JSON)',npm],['Changelog',tag+'CHANGELOG.md'],['License',tag+'LICENSE'],['Contributing',tag+'CONTRIBUTING.md'],['Security reporting',tag+'SECURITY.md'],['Roadmap','/roadmap/']].map(([label,url])=>`<li><a href="${url}">${label}</a></li>`).join('')}</ul>`],
  roadmap: ['Roadmap','Outpost Server is in development','The initial design passed review (G0). Shared operations, remote enqueue and remote agent approvals are planned. No Server release is available. Standalone users have nothing to migrate.',
  `<h2>Pending approval</h2><p>Synthetic example for a planned workflow. A remote action waits for a reviewer. While approval is pending, the outbox remains empty. This is separate from the shipped stdio tools.</p>`]
}
