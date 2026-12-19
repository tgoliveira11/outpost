# B27 static renderer evidence

The Server accepts JSON data. The digest is lowercase SHA-256 over UTF-8 canonical JSON excluding only the top-level `digest`. The RFC 8785 subset accepts objects, Unicode strings and safe integers, sorting keys by UTF-16 code units. A digest binds content to the declared locale, version, compiler and source commit. Publisher authorization and source attestation are separate checks.

Only strings matching the complete declared variable set can fill `{{name}}` slots. Substitution runs once and escapes HTML text. The restricted markup grammar allows p, strong, em, ul, li and br. Links need an exact approved canonical HTTPS address and a static label. The default link list is empty. Subjects reject line breaks and tabs after substitution.

The parser caps canonical input at 128 KiB, variables at 32, values at 2,048 code points each, nesting at 16 HTML levels, parts at 1,024 and substitutions at 256. All output together fits 64 KiB and the subject fits 200 code points. Invalid data fails with `unprocessable`.

`renderIsolated` runs one request per worker with an empty environment, empty execution arguments, 32 MiB old and 8 MiB young generation limits, up to four concurrent workers per module instance. Startup has a separate two-second timeout. The 50 ms render timeout starts at readiness and includes message transfer. Worker failure or saturation returns `unavailable`. Workers provide resource isolation within the process. Deployment still needs its own OS or runtime I/O policy.

## Local verification

Node 26.14.0 passed both commands for en and pt-BR using the Outpost G4 closure notice and G5 transition. Run from `apps/server` with the notice source from commit `4166ed2998696c214d407cf4b8ce8477d06b450e`.

```sh
verify_notice() {
  node "$@" --input-type=module <<'JS'
import {readFileSync} from 'node:fs'
import {notice} from './templates/notice.mjs'
import {manifestDigest,renderTemplate,renderIsolated} from './src/renderer.ts'
import assert from 'node:assert/strict'
const source=JSON.parse(readFileSync('templates/gate-closed.json'))
if(process.permission) {
process.permission.drop('fs.read')
for(const k of ['fs.read','fs.write','child','net','worker','addons','ffi']) assert.equal(process.permission.has(k),false,k)
}
for(const locale of Object.keys(source.locales)){
 const data=notice(source,'4166ed2998696c214d407cf4b8ce8477d06b450e',locale)
 const manifest={...data,digest:manifestDigest(data)}
 const result=renderTemplate(manifest,{gate:'G4',next:'G5'})
 assert(result.subject.includes('G4') && result.text.includes('G5') && result.html.includes('<strong>G4</strong>'))
 if(!process.permission) assert.deepEqual(await renderIsolated(manifest,{gate:'G4',next:'G5'}),result)
 console.log('PASS',locale)
}
JS
}
verify_notice --permission --allow-fs-read="$PWD" --disallow-code-generation-from-strings
verify_notice
```

The first run drops file read access after loading code and source, verifies denied permissions and exercises the pure renderer. The second compares the isolated worker's entire output against the pure renderer. This checks the real notice only. It does not exercise hostile inputs, forced timeout, deployed sandbox permissions, database state or message delivery.
