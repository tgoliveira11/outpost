import {lstatSync, mkdirSync, readFileSync, writeFileSync} from 'node:fs'
import {canonical, manifestDigest, renderTemplate} from '../server/src/renderer.ts'
import metadata from './package.json' with {type:'json'}

function requireValid(condition) {
  if (!condition) throw Error('invalid')
}

// Run in a private, immutable checkout. Do not execute consumer code.
function pathParts(path) {
  const parts=path.split('/')
  for (const component of parts)
    requireValid(/^[a-zA-Z0-9_-][a-zA-Z0-9_.-]*$/.test(component) && !component.endsWith('.'))
  for (let i=1; i<parts.length; i++)
    requireValid(lstatSync(parts.slice(0,i).join('/')).isDirectory())
  return path
}

function source(path) {
  const stat=lstatSync(pathParts(path))
  requireValid(path.endsWith('.json') && stat.isFile() && stat.nlink===1 && stat.size<=1048576)
  const raw=new TextDecoder('utf-8',{fatal:true}).decode(readFileSync(path))
  const value=JSON.parse(raw)
  // Enforce one serialization to reject duplicate keys even when escaped.
  requireValid(raw===JSON.stringify(value,null,2)+'\n')
  const strings=JSON.stringify(value)
  requireValid(!/-----BEGIN |@|(?:gh[pousr]_|github_pat_|AKIA|sk_live_|opk_|Bearer )|[A-Za-z0-9_+-]{40,}/i.test(strings))
  return value
}

function keys(obj) {
  requireValid(obj && Object.getPrototypeOf(obj)===Object.prototype)
  requireValid(Object.keys(obj).every(k=>!k.includes(",")))
  return Object.keys(obj).sort().join(',')
}

function compile([input, snapshots, commit, output]) {
  requireValid(process.argv.length===6 && /^[a-f0-9]{40}$/.test(commit))
  const app=source(input)
  const golden=source(snapshots)
  requireValid(keys(app)==='id,locales,variables,version' && keys(golden)==='locales,values')
  const {id, version, variables}=app
  const locales=Object.keys(app.locales).sort()
  requireValid(locales.length>0 && locales.length<=32 && keys(app.locales)===keys(golden.locales))
  const compiler=metadata.version
  const lock={id, version, compiler, commit, locales:Object.create(null)}
  const files=new Map()
  let signature
  for (const locale of locales) {
    const fields=app.locales[locale]
    requireValid(keys(fields)==='html,subject,text' && Object.hasOwn(golden.locales,locale))
    const variant={format:'outpost-static-1',id,version,locale,variables,compiler,commit,...fields}
    const digest=manifestDigest(variant)
    const manifest={...variant,digest}
    requireValid(Buffer.byteLength(canonical(manifest))<=131072)
    const rendered=renderTemplate(manifest,golden.values)
    requireValid(canonical(rendered)===canonical(golden.locales[locale]))
    // The renderer already validated markup. Inspect text spans without rewriting HTML.
    const visible = /[\p{L}\p{N}]/u
    requireValid(visible.test(rendered.subject) && visible.test(rendered.text) &&
      rendered.html.split(/<[^>]*>/).some(span=>visible.test(span)))
    const slots=v=>JSON.stringify((v.match(/\{\{[^{}]+\}\}/g)??[]).sort())
    const parity=slots(fields.subject)+'/'+slots(fields.text)
    requireValid(slots(fields.text)===slots(fields.html) && (!signature || signature===parity))
    signature=parity
    lock.locales[locale]=digest
    files.set(digest+'.json',canonical(manifest))
  }
  mkdirSync(pathParts(output),{mode:0o700})
  files.set('lock.json',canonical(lock))
  for (const [file,bytes] of files)
    writeFileSync(output+'/'+file,bytes,{flag:'wx',mode:0o600})
}

try {
  compile(process.argv.slice(2))
} catch {
  console.error('Static build refused. Check paths, snapshots, redaction, locale parity and grammar. Use mode A local rendering for dynamic slots or unsupported markup.')
  process.exitCode=1
}
