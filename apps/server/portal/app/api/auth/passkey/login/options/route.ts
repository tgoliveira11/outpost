import { invited, secureAuth } from "@/lib/secure";
import { reject, sameSite } from "@/app/api/guard";

export async function POST(req: Request) {
  if (!sameSite(req)) return reject();
  const body = await req.json().catch(() => null);
  if (!body || typeof body !== "object" || Array.isArray(body)) return reject(400);
  if (body.email !== undefined && !invited(body.email)) return reject(400);
  // Ignore browser-supplied credential and user hints. Empty requests use
  // discoverable credentials without disclosing the owner’s credential IDs.
  const headers = new Headers(req.headers);
  headers.delete("content-length");
  headers.set("content-type","application/json");
  return secureAuth.routes.passkeyLoginOptions.POST(new Request(req.url, {
    method:"POST", headers, body: JSON.stringify(body.email === undefined ? {} : { email: body.email.trim().toLowerCase() })
  }));
}
