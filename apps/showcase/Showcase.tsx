import type { ReactNode } from "react";
import { publicPostPath } from "@/modules/posts/slug";
import { getHomePagePosts } from "@/modules/public/public-posts.service";
import { pages, github, tag } from "./guides";
import "./style.css";

export function Frame({children}: {children: ReactNode}) {
  return <div className="outpost">
    <a href="#main" className="skip">Skip to content</a>
    <header><div className="wrap">
      <a className="brand" href="/"><img width="32" height="32" src="/mark.svg" alt=""/>Outpost</a>
      <a className="version" href={tag+"CHANGELOG.md"}>v2.1.1</a>
      <nav aria-label="Main"><a href="/start">Docs</a><a href="/blog">Journal</a><a href="/roadmap">Roadmap</a><a href={github}>GitHub ↗</a></nav>
    </div></header>
    <main id="main" className="wrap">{children}</main>
    <footer className="wrap">
      <div className="release"><a href={tag+"CHANGELOG.md"}>Standalone 2.1.1</a> · Shipped · Reviewed <time dateTime="2026-12-19">19 December 2026</time></div><span>Outpost · MIT · <a className="credit" href="https://github.com/tgoliveira11/postforge">Powered by PostForge</a></span><a href="/security">Security</a><a href="/community">Community</a><a href="/rss.xml">RSS</a></footer>
  </div>
}

export async function Home() {
  const {featuredPost, recent} = await getHomePagePosts();
  const entries = featuredPost ? [featuredPost, ...recent] : recent;
  return <Frame>
    <section className="hero">
      <div><small><i/>Transactional outbox for Node.js</small>
        <h1>Queue email in PostgreSQL.<br/><em>Track what happens next.</em></h1>
        <p>Outpost persists transactional email alongside your business data. A worker handles retries. Provider acceptance comes first. Verified Resend webhooks track delivery.</p>
        <div className="actions"><a className="button" href="/start">Get started →</a><a href="/blog">Read the journal</a></div>
      </div>
      <figure><img src="/stack.svg" width="520" height="428" alt="An envelope above a worker and its persistent outbox"/></figure>
    </section>
    <ol className="rail">
      <li>Business transaction<b>Save the order</b></li><li>PostgreSQL<b>Queue its receipt</b></li>
      <li>Worker<b>Claim a due row</b></li><li>Provider<b>Accept the email</b></li>
    </ol>
    <section className="journal"><small><i/>Outpost journal</small>
      {entries.length ? <><h2>Latest articles</h2><ul>{entries.map(({post}) =>
        <li key={post.id}><a href={publicPostPath(post.slug)}>{post.title}</a><p>{post.excerpt}</p></li>)}</ul></>
        : <><h2>Explore the documentation</h2><p>No articles have been published yet. <a href="/reliability">See how retries work →</a></p></>}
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
