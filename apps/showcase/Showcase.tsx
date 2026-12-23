import type { ReactNode } from "react";
import { publicPostPath } from "@/modules/posts/slug";
import { getHomePagePosts } from "@/modules/public/public-posts.service";
import { pages, github, versions, standaloneRelease, serverRelease, launchSlug, mcpRegistry, mcpPackage, mcpScan } from "./guides";
import "./style.css";

export function Frame({children}: {children: ReactNode}) {
  return <div className="outpost">
    <a href="#main" className="skip">Skip to content</a>
    <header><div className="wrap">
      <a className="brand" href="/"><img width="32" height="32" src="/mark.svg" alt=""/>Outpost</a>
      <nav aria-label="Product releases" className="versions">
        <a href={standaloneRelease}>Standalone <b>{versions.standalone}</b></a>
        <a href={serverRelease}>Server <b>{versions.server}</b> <span>Pre-release</span></a>
        <a href={mcpPackage}>MCP <b>{versions.mcp}</b></a>
      </nav>
      <nav aria-label="Main"><a href="/start">Docs</a><a href="/#journal">Journal</a><a href="/roadmap">Server</a><a href={github}>GitHub ↗</a></nav>
    </div></header>
    <main id="main" className="wrap">{children}</main>
    <footer className="wrap">
      <div className="release">
        <a href={standaloneRelease}>Standalone {versions.standalone}</a>
        <a href={serverRelease}>Server {versions.server} · Pre-release</a>
        <a href={mcpPackage}>MCP {versions.mcp}</a>
      </div><span>Outpost · MIT · <a className="credit" href="https://github.com/tgoliveira11/postforge">Powered by PostForge</a></span><a href="/security">Security</a><a href="/community">Community</a><a href="/rss.xml">RSS</a></footer>
  </div>
}

export async function Home() {
  const {featuredPost, recent} = await getHomePagePosts();
  const entries = featuredPost ? [featuredPost, ...recent] : recent;
  return <Frame>
    <aside className="launch" aria-label="Release announcement">
      <div><strong>Outpost Server {versions.server}</strong> <span>Recovery without idle polling</span></div>
      <a href={entries.some(({post})=>post.slug===launchSlug) ? publicPostPath(launchSlug) : serverRelease}>Explore the release →</a>
    </aside>
    <section className="hero">
      <div><small><i/>Transactional email · TypeScript</small>
        <h1>Queue it once.<br/><em>Follow every delivery.</em></h1>
        <p>Save email with your business data in PostgreSQL, or connect multiple apps to one private Outpost Server. Trace each message from a durable queue to a verified delivery event.</p>
        <div className="actions"><a className="button" href="/start">Get started →</a><a href="#modes">Compare modes ↓</a></div>
      </div>
      <figure><img src="/stack.svg" width="520" height="428" alt="An envelope above a worker and its persistent outbox"/></figure>
    </section>
    <ol className="rail">
      <li>Persist the message<b>PostgreSQL</b></li><li>Claim a lease<b>Worker</b></li>
      <li>Accept the request<b>Provider</b></li><li>Confirm delivery<b>Resend webhook</b></li>
    </ol>
    <section className="spread" id="modes">
      <small><i/>Deployment options</small><h2>Where should your queue live?</h2>
      <div className="pair">
        <div>
          <small>01 · MIT package · v{versions.standalone}</small><h3>Standalone</h3>
          <p>Keep the outbox inside your Node.js app. Save an order and its receipt in the same database transaction with a transaction-bound repository.</p>
          <ul><li>PostgreSQL and Drizzle adapters</li><li>Resend, SMTP or a custom transport</li><li>Next.js routes and React admin components</li></ul>
          <a href="/start">Install Standalone →</a>
        </div>
        <div>
          <small>02 · Private deployment · v{versions.server}</small><h3>Outpost Server</h3>
          <p>Give each app its own credentials, sender policy and quotas. One team operates the central queue, the Worker and the provider connection.</p>
          <ul><li>Project keys issued through Secure Auth</li><li>Immediate Worker wake with scheduled recovery</li><li>Vault authorization for each message</li></ul>
          <a href="/roadmap">Explore the Server →</a>
        </div>
      </div>
    </section>
    <section className="sample">
      <div><small><i/>Standalone · TypeScript</small><h2>One receipt per order</h2>
        <p>If a request times out, retry with the same order key. Outpost deduplicates the enqueue. A separate worker picks up the saved receipt.</p>
        <a href="/reliability">Understand retries and leases →</a>
      </div>
      <pre><code>{`await outpost.send({
  idempotencyKey: "receipt-" + order.id,
  to: customer.email,
  template: {
    id: "receipt",
    version: 1,
    vars: { order: order.id }
  }
});`}</code></pre>
    </section>
    <section className="spread">
      <small><i/>Operations</small><h2>After the message is queued</h2>
      <div className="features">
        {[
          ["Admin","Follow a failed send","Inspect queue state, audit history and suppression entries in the Standalone admin. Review dead letters before replaying a message.","/operations"],
          ["Identity","Control who can send","Use the Server admin with MFA to rotate machine keys, restrict sender domains and set a default From address per project.","/roadmap#admin"],
          ["Delivery","Protect sender reputation","Verify signed Resend events and suppress future sends after hard bounces or complaints. SMTP stops at acceptance.","/providers"],
          ["Tracking","Distinguish delivery from opens","The Outpost and PostForge showcases record the first image load separately from delivery. Image proxies can trigger it. Neither showcase tracks clicks.","/roadmap#opens"],
          ["Security","Protect stored content","Choose AES, hybrid RSA or ML-KEM-768 in Standalone. The private Server separates sealing from authorized opening through the Service Vault.","/security"],
          ["Templates","Keep receipts reproducible","Register versioned templates, pin the revision for each send and escape HTML variables. Replace an email design without rewriting the order flow.","/templates"]
        ].map(([category,title,copy,url])=><div key={category}><small>{category}</small><h3><a href={url}>{title} ↗</a></h3><p>{copy}</p></div>)}
      </div>
    </section>
    <section className="sample agent">
      <div><small><i/>Model Context Protocol</small><h2>Give an agent a narrow role</h2>
      <p>Run MCP locally over stdio. Keep secrets in the trusted host and decide which actions an agent can request.</p>
      <a href="/agents">Explore the MCP tools →</a></div>
      <div><h3>Standalone actions</h3><p>The host resolves references into an approved recipient and message. An optional encrypted inbox gives the app its own copy.</p>
      <h3>Server project mail</h3><p>The private client uses a dedicated project key and a verified owner address. The host asks for approval on each send. Outpost renders approved text as HTML with a plain-text alternative.</p>
        <div className="topics">
          <a rel="noopener noreferrer" href={mcpRegistry}>Official MCP Registry ↗</a>
          <a rel="noopener noreferrer" href={mcpPackage}>npm · v{versions.mcp} ↗</a>
          <a href="https://www.tgoliveira11.tech/consulting/mcp-development" target="_blank" rel="noopener noreferrer">Custom MCP integration consulting ↗</a>
          <a rel="noopener noreferrer" href={mcpScan}>MCP v1.0.0 · Security scan · Grade A by mcprush ↗</a>
        </div></div>
    </section>
    <section className="spread questions"><small><i/>Field notes</small><h2>Before you integrate</h2>
      <details><summary>Can I switch providers?</summary><p>In Standalone, swap the transport adapter at the composition root. Check its delivery events and idempotency guarantees before changing providers.</p></details>
      <details><summary>What happens if the Worker is offline?</summary><p>The saved message stays in the database. A delayed check can wake the Worker again if the immediate signal fails. Expiry and suppression still apply, and uncertain sends can be held for review.</p></details>
      <details><summary>What can the provider see?</summary><p>Encryption protects stored recipient and body fields when enabled. The delivery provider receives readable content. Plan retention for messages, audit records and backups separately.</p></details>
    </section>
    <section className="journal" id="journal">
      <small><i/>Outpost journal</small><h2>From the engineering team</h2>
      <div className="library">
        <form action="/search" role="search">
          <label htmlFor="query">Search published articles</label>
          <div><input id="query" name="q" type="search" placeholder="Try delivery or MCP" required/>
          <button type="submit" className="button">Search</button></div>
        </form>
        <nav aria-label="Journal"><a href="/blog">All articles</a><a href="/categories">Categories</a><a href="/tags">Tags</a><a href="/rss.xml">RSS ↗</a></nav>
      </div>
      {entries.length ? <ul>{entries.map(({post,category,tags}) =>
        <li key={post.id}>
          <small>{post.id===featuredPost?.post.id ? "Featured" : "Article"}
            {category && <a href={"/categories/"+category.slug}>{category.name}</a>}
            {post.readingTimeMinutes ? <span>{post.readingTimeMinutes} min read</span> : null}
            {post.publishedAt && <time dateTime={new Date(post.publishedAt).toISOString()}>{new Date(post.publishedAt).toLocaleDateString("en-GB",{timeZone:"UTC",dateStyle:"medium"})}</time>}
          </small>
          <h3><a href={publicPostPath(post.slug)}>{post.title}</a></h3>
          <p>{post.excerpt}</p>
          <div className="topics">{tags.map(tag=><a key={tag.slug} href={"/tags/"+tag.slug}>#{tag.name}</a>)}</div>
        </li>)}</ul>
        : <p>While the first articles are being prepared, explore the <a href="/reference">package reference</a> and <a href="/community">community guide</a>.</p>}
    </section>
  </Frame>
}

export function Guide({slug}: {slug: keyof typeof pages}) {
  const [label,title,description,body] = pages[slug];
  return <Frame><div className="docs">
    <nav aria-label="Documentation">{Object.entries(pages).map(([path,[name]]) =>
      <a key={path} aria-current={path===slug?"page":undefined} href={"/"+path}>{name}</a>)}</nav>
    <article><small><i/>{label}</small><h1>{title}</h1><p>{description}</p>
      {/* Only source-controlled guide markup. Editorial content uses PostForge's own renderer. */}
      <div dangerouslySetInnerHTML={{__html: body}}/>
    </article>
  </div></Frame>
}
