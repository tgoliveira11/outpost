import { mkdirSync, writeFileSync, copyFileSync } from 'node:fs'
import { pages, github, tag } from './pages.mjs'

const origin = 'https://outpost.tgoliveira11.tech'
const production = process.env.VERCEL_ENV === 'production'
const keys = Object.keys(pages)
const path = key => key ? `/${key}/` : '/'
const write = (file, data) => writeFileSync('dist/' + file, data)
mkdirSync('dist', { recursive: true })
for (const asset of ['stack.svg','mark.svg','style.css','demo.js']) copyFileSync(new URL(asset, import.meta.url), 'dist/'+asset)
for (const key of [...keys,'404']) {
  const missing = key === '404'
  const [,title,description,body] = pages[key] ?? ['', 'Page not found', 'This address does not exist.', '<a href="/">Back to Outpost →</a>']
  const url = origin + path(key)
  const link = item => `<a href="${path(item)}"${key===item?' aria-current="page"':''}>${pages[item][0]}</a>`
  const article = `<div class="docs"><nav aria-label="Guides">${keys.slice(1).map(link).join('')}</nav>
    <article><small><i></i> ${key==='roadmap'?'Server · Planned':'Standalone · Shipped'} / ${pages[key]?.[0] || '404'}</small>
    <h1>${title}</h1><p>${description}</p>${body}</article></div>`
  if (!missing) mkdirSync('dist'+path(key), {recursive:true})
  write(missing?'404.html':path(key).slice(1)+'index.html', `<!doctype html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>${title} | Outpost</title><meta name="description" content="${description}">
${production && !missing?'':'<meta name="robots" content="noindex">'}
${missing?'':`<link rel="canonical" href="${url}">
<script type="application/ld+json">${JSON.stringify({'@context':'https://schema.org','@type':'WebPage',name:title,description,url,about:{'@type':'SoftwareSourceCode',name:'Outpost',version:'2.1.1',codeRepository:github}})}</script>`}
<link rel="icon" href="/mark.svg"><link rel="stylesheet" href="/style.css">
${key?'':'<script defer src="/demo.js"></script>'}</head>
<body><a class="skip" href="#main">Skip to content</a>
<header><div class="wrap"><a class="brand" href="/"><img src="/mark.svg" width="35" height="35" alt="">Outpost</a><a class="version" href="/reference/">v2.1.1</a>
<nav aria-label="Main"><a href="/start/">Docs</a>${link('providers')}${link('community')}<a href="${github}">GitHub ↗</a></nav></div></header>
<main class="wrap" id="main">${key?article:body}</main>
<footer class="wrap"><span>Standalone · Shipped · <a href="${tag}README.md">v2.1.1 ↗</a></span><span>Tested on Node.js 20 · Reviewed 19 Dec 2026</span>
<a href="/security/">Security</a><a href="/roadmap/">Roadmap</a></footer></body></html>`)
}
write('robots.txt', `User-agent: *
Allow: /
${production?'Sitemap: '+origin+'/sitemap.xml':''}
`)
write('sitemap.xml', `<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">${keys.map(key=>`<url><loc>${origin+path(key)}</loc></url>`).join('')}</urlset>`)
write('llms.txt', '# Outpost standalone 2.1.1\n\n' + keys.filter(k=>k!=='roadmap').map(k=>`- [${pages[k][1]}](${origin+path(k)}) — ${pages[k][2]}`).join('\n'))
