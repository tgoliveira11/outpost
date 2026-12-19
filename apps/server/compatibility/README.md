# B12 standalone compatibility

From the repository root with Node 20 and the locked development dependencies installed, run

```sh
npm run validate
npm run audit:security
node apps/server/compatibility/verify.mjs
```

The verifier packs the current build and prints its SHA-256. A temporary npm
consumer installs only Outpost and Zod. It checks native key authorization,
revocation, encrypted inbox action deduplication and permanent provider errors.
It then installs the root lockfile versions of Drizzle and PGlite, applies the
checkout's SQL migrations and checks both rollback and commit with a fake
provider. The consumer is removed even on failure. npm may need registry access.
This checks one in-memory SQL connection and makes no claim about concurrent
Postgres sessions or live delivery.

## Separate HTTP status check

Run `node apps/server/compatibility/verify.mjs --http` to also check the
installed Next router's response codes. On baseline 17ac9aa, the 2.1.1 ESM
package returns 200 for a valid key and 500 for missing, insufficiently scoped
and revoked keys. The HTTP probe fails until those errors return 401, 403 and
401 respectively. The native API rejects all three as expected. A passing
standalone check does not establish HTTP status compatibility.
