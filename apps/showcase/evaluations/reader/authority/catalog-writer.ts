import {control} from "./client";
import {db as reader} from "@/db/get-reader";
import {randomUUID} from "node:crypto";
import {sql} from "drizzle-orm";
import {db,publisherDb} from "@/db/get-db";
import {catalogBinding} from "./catalog-store";
import {catalogSchema,canUseCatalog} from "./catalog";
import {publicPayload} from "./projection";
type Tx = Parameters<Parameters<typeof db.transaction>[0]>[0];
async function lock(tx: Tx) {
  await tx.execute(sql`select pg_advisory_xact_lock(13744683)`);
}

export async function catalogTransaction<T>(write: (tx: Tx) => Promise<T>): Promise<T> {
  if (process.env.READER_CATALOG !== "true") {
    if (process.env.READER_CATALOG_READS === "true") throw Error("Inconsistent reader flags");
    return db.transaction(write);
  }
  if (process.env.READER_CATALOG_AUTH !== "oidc" || process.env.READER_CATALOG_STORE !== "private") throw Error("Private OIDC store required");
  const target = catalogBinding();
  if (!target) throw Error("Missing catalog binding");
  const binding = target.url || target.file;
  const generation = randomUUID();
  const header = { schema: 1, namespace: target.namespace, generation };
  const writer = publisherDb();
  const { result, xid } = await writer.transaction(async tx => {
    await lock(tx);
    const [guard] = await tx.execute(sql`
      select count(*)::int as n from pg_trigger where tgname='catalog_guard' and tgenabled='A'
      and tgtype=62 and tgqual is null and tgfoid='postforge_reader.require_fence()'::regprocedure
      and tgrelid in ('public.posts'::regclass,'public.tags'::regclass,'public.categories'::regclass,
        'public.post_tags'::regclass,'public.assets'::regclass,'public.blog_settings'::regclass,'public.redirects'::regclass)`);
    if (guard.n !== 7) throw Error("Missing catalog guards");
    const [current] = await tx.execute(sql`select binding from postforge_reader.catalog`);
    if (current?.binding !== binding) throw Error("Catalog binding mismatch");
    const [record]=await tx.execute(sql`select pg_current_xact_id()::text xid`);
    const xid=String(record.xid);
    await control("invalidate",xid,generation);
    await tx.execute(sql`update postforge_reader.catalog set generation=${generation},writer=pg_current_xact_id()
      where binding=${binding}`);
    const result = await write(tx);

    return {result,xid};
  });
  // A failed refresh leaves the origin pending and the committed mutation intact.
  try {
    const payload=await reader.transaction(async tx=>{
      await tx.execute(sql`set local timezone='UTC'`);
      const [row]=await tx.execute(sql.raw(publicPayload));
      return String(row.result);
    });
    if(canUseCatalog(catalogSchema.parse(JSON.parse(payload))))await control("promote",xid,generation,payload);
  } catch {
    console.warn("Catalog pending. Serving live SQL.");
  }
  return result;
}
export function catalogWrite<T>(write: (client: Pick<Tx,"insert"|"update"|"delete"|"select">) => Promise<T>) {
  return catalogTransaction(write);
}
