import {readFileSync} from "node:fs";
import assert from "node:assert/strict";
const sql=name=>readFileSync(new URL(name+".sql",import.meta.url),"utf8");
export function install(namespace){
 assert.match(namespace,/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/);
 const preflight=`
LOCK TABLE postforge_reader.pending_proof IN ACCESS EXCLUSIVE MODE;
DO $scope$
BEGIN
 IF NOT EXISTS (SELECT FROM postforge_reader.catalog WHERE singleton AND writer IS NULL
   AND binding='https://yizltpziffaeinzf.private.blob.vercel-storage.com/reader-catalog/${namespace}.json')
 OR EXISTS(SELECT FROM postforge_reader.pending_proof)
 OR EXISTS(SELECT FROM pg_roles WHERE rolname='outpost_showcase_attestor' AND rolcanlogin)
 OR EXISTS(SELECT FROM pg_stat_activity WHERE usename='outpost_showcase_attestor')
 OR EXISTS(SELECT FROM pg_roles WHERE rolname IN ('outpost_showcase_writer','outpost_showcase_app','outpost_showcase_publisher')
 AND (has_any_column_privilege(oid,'postforge_reader.pending_proof','SELECT,INSERT,UPDATE,REFERENCES')
 OR has_table_privilege(oid,'postforge_reader.pending_proof','DELETE,TRIGGER,TRUNCATE')))
 THEN RAISE EXCEPTION 'Unsafe authority binding'; END IF;
END $scope$;
GRANT INSERT(tx,binding,generation,etag) ON postforge_reader.pending_proof TO outpost_showcase_attestor;
`;
 const proof=sql("attestation-lab").split("CREATE FUNCTION postforge_reader.verify_pending()")[1];
 assert(proof.endsWith("COMMIT;\n"));
 const guard=sql("guards");
 const result=guard.replace("DO $$",()=>preflight+sql("writer-access")+"\nDO $$")
   .replace(/COMMIT;\s*$/,()=>sql("public-projection")+"\n"+sql("proof-window")+"\nCREATE FUNCTION postforge_reader.verify_pending()"+proof);
 assert(!result.includes("ALTER ROLE") && result.includes("CREATE TRIGGER verify_pending"));
 return result;
}
export function reverse(){
 return sql("rollback").replace("DROP FUNCTION postforge_reader.require_fence();",()=>`
DROP FUNCTION postforge_reader.require_fence();
DO $scope$ BEGIN
 IF EXISTS(SELECT FROM pg_roles WHERE rolname='outpost_showcase_attestor' AND rolcanlogin)
 OR EXISTS(SELECT FROM pg_stat_activity WHERE usename='outpost_showcase_attestor')
 THEN RAISE EXCEPTION 'Stop authority first'; END IF;
END $scope$;
REVOKE INSERT(tx,binding,generation,etag) ON postforge_reader.pending_proof FROM outpost_showcase_attestor;
DROP TRIGGER verify_pending ON postforge_reader.catalog;
UPDATE postforge_reader.catalog SET writer=NULL, generation=gen_random_uuid() WHERE singleton;
DELETE FROM postforge_reader.pending_proof;
DROP FUNCTION postforge_reader.verify_pending();
DROP TRIGGER check_window ON postforge_reader.pending_proof;
DROP FUNCTION postforge_reader.check_window();
DROP FUNCTION postforge_reader.public_payload();
`+sql("writer-revert"));
}
