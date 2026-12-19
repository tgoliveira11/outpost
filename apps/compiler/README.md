# B28 · Static compiler

Private Node 26 build tool. No runtime package dependencies. The compiler imports the [Server grammar and renderer](../server/src/renderer.ts) from the trusted tooling checkout. Run it on an isolated runner without application secrets. Inputs must be regular UTF-8 JSON files in an immutable checkout. Use paths below the current directory with no dot segments, hard links or symlinks. Use an existing parent and a fresh output directory. Discard any output on failure.

From the repository root, run the following local check against the original notice source revision.

```sh
npm --prefix apps/compiler run check
node apps/compiler/build.mjs apps/server/templates/gate-closed.json apps/compiler/gate-closed.golden.json 4166ed2998696c214d407cf4b8ce8477d06b450e out
```

The [source](../server/templates/gate-closed.json) declares a family, positive version, shared variable schema and translations. The [reviewed expected output](gate-closed.golden.json) binds the locale set and nonpersonal values to complete rendered subject, HTML and text. Serialize both inputs with JSON.stringify(value, null, 2) and one final LF. A source change requires independent snapshot review. The compiler enforces slot parity across languages by channel and between plain text and HTML. It accepts only static, link-free markup and checks for visible content. Secret and address pattern checks are heuristic. Accessibility, private data and dependency review remain necessary.

Keep dynamic loops, business logic and sensitive links in mode A. Precompute finite alternatives as separate static variants. Never import application modules into the compiler. Rebuild all inputs on uncertain diffs. For a new release, increase the family version. Never replace a previous coordinate with a rebuild.

The output contains canonical manifest files named by digest and a canonical lock.json written last. The commit argument is metadata. Verify its origin, the complete approved locale set and every artifact before publication. This local check does not attest identity or authorize registry access. The check runs two clean subprocess builds with the real bilingual notice and rejects an executable module. A real unsupported dynamic-slot case remains pending.
