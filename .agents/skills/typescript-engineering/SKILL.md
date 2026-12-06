---
name: typescript-engineering
description: TypeScript and module-boundary rules for the Outpost repository. Use when editing src/, tests, or tsup entry points.
---

# TypeScript in this repo

Dependencies point inward: `src/domain/` then `src/ports/` then `src/application/` then adapters, HTTP, and workers. `src/create-outpost.ts` is the only composition root.

- Node 18.17 is the declared engine. CI uses Node 20. Prefer Node 20 for `npm run validate`.
- The package is ESM (`"type": "module"`) with a CJS build from tsup. Do not assume one `instanceof` check works across `dist/index.js` and `dist/adapters/index.js`. `splitting` is false.
- Runtime dependency is `zod` 4.6.7. It is not re-exported. Drizzle, Next, React, nodemailer, and OpenTelemetry are peers. Do not add a dependency for an agent task.
- `npm run lint` and `npm run typecheck` are both `tsc --noEmit`. There is no ESLint script.
- Path imports inside `src/` use the `.js` suffix in TypeScript source.
- Public types that mention `Buffer` need `@types/node` in a consumer project. Do not change that unless the task says so.

Read `docs/architecture.md` before moving a type across layers.
