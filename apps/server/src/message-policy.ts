import { createHash, randomBytes } from "node:crypto";
import { transaction, type Connection, type Identity, type Pool } from "./transaction.ts";

// Only a trusted queue consumer chooses a namespace and message ID. Keep the
// capability in memory and do not contact the Server before the claim commits.
export async function reservePolicy(db: Pick<Connection,"query">, messageId:string, ticket:Buffer) {
  if (!messageId || ticket.length !== 32) throw Error("Invalid lease");
  const digest=createHash("sha256").update(ticket).digest();
  await db.query("select op.claim_policy($1,$2)",[messageId,digest]);
}

export async function requestPolicy(ticket:Buffer, signal?:AbortSignal) {
  if (ticket.length !== 32) throw Error("Invalid ticket");
  return fetch("https://outpost-server.vercel.app/api/message-policy", {
    method:"POST",redirect:"error",cache:"no-store",signal:signal ?? AbortSignal.timeout(58000),
    headers:{Authorization:"Bearer "+ticket.toString("hex")}
  });
}

export async function decideMessage(pool:Pool,identity:Identity,messageId:string) {
  const ticket=randomBytes(32);
  try {
    await transaction(pool,"worker",identity,db=>reservePolicy(db,messageId,ticket));
    const response=await requestPolicy(ticket);
    if (response.status!==200) throw Error("Decision unavailable");
    const data=await response.json();
    if (!Number.isSafeInteger(data?.revision) || data.revision<0 ||
        typeof data.authorized!=="boolean" || data.delivery!==false) throw Error("Invalid decision");
    return {revision:data.revision as number,authorized:data.authorized as boolean,delivery:false as const};
  } finally {
    ticket.fill(0);
  }
}
