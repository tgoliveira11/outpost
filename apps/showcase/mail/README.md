# Showcase identity mail

[render.mjs](render.mjs) produces English HTML and plain text for the approved showcase recipient. The Worker must authenticate and open a sealed intent before rendering. This module cannot select a recipient, send mail, verify token validity or grant delivery permission. Do not log input or output. Disable provider click tracking for account links.

The published Secure Auth 0.16.1 account service generates 32 random bytes encoded as unpadded base64url. Only `verify` and `reset` accept the canonical 43-character token. Links point to the fixed showcase origin. Expiry runs from issuance (24 hours for verification and one hour for reset). Use a shorter queue lifetime and suppress superseded requests before delivery. Notification templates omit device and location information. The manual `validation` intent needs a separate operator authorization and must never be selectable by the public authentication flow.

Run `node --test apps/showcase/mail/render.test.mjs` from the repository root. These local checks cover all seven intents, plain text parity, action destinations and malformed inputs. They do not establish provider acceptance, inbox delivery or email client compatibility.

To inspect local samples, run from this directory with Node 26. The synthetic links are inert account tokens. Never use live tokens in previews.

```sh
node --input-type=module <<'JS'
import {render} from './render.mjs';
import {mkdtempSync, writeFileSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
const dir = mkdtempSync(join(tmpdir(), 'showcase-mail-'));
for (const kind of ['verify','reset','sign-in','password-changed','two-factor-disabled','email-changed','validation']) {
  const {html,text} = render(['reset','verify'].includes(kind) ? {kind,token:'A'.repeat(43)} : {kind});
  writeFileSync(join(dir, kind+'.html'), html);
  writeFileSync(join(dir, kind+'.txt'), text);
}
console.log(dir);
JS
```
