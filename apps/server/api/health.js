import { SECURE_AUTH_PACKAGE_VERSION } from "@tgoliveira/secure-auth";
import { release } from "../provenance/pins.mjs";
import { activationApproved, requireApiKeys } from "../src/activation.mjs";
import { checkAccess } from "../db/check-access.mjs";

let refresh;
let validUntil = 0;

async function inspect() {
  if (SECURE_AUTH_PACKAGE_VERSION !== release.version || activationApproved()) return false;
  try {
    requireApiKeys();
    return false;
  } catch (error) {
    if (error.message !== "unavailable") return false;
  }
  const app = process.env.DATABASE_URL;
  const auth = process.env.SECURE_AUTH_DATABASE_URL;
  if (!app || !auth || new URL(app).host !== new URL(auth).host) return false;
  const checks = await Promise.allSettled([
    checkAccess(app, "outpost_server_app"),
    checkAccess(auth, "outpost_verifier"),
  ]);
  return checks.every(check => check.status === "fulfilled");
}

// One bounded read-only check per warm instance. Never cache authorization decisions.
export function healthy() {
  if (!refresh || Date.now() >= validUntil) {
    validUntil = Infinity;
    let timer;
    const deadline = new Promise(resolve => { timer = setTimeout(() => resolve(false), 18000); });
    refresh = Promise.race([inspect(), deadline]).catch(() => false).then(ok => {
      clearTimeout(timer);
      validUntil = Date.now() + (ok ? 60000 : 15000);
      if (!ok) console.error("Server readiness checks failed");
      return ok;
    });
  }
  return refresh;
}

export default async function health(req, res) {
  res.setHeader("Cache-Control", "no-store");
  res.setHeader("Content-Type", "application/json; charset=utf-8");
  if (!["GET","HEAD"].includes(req.method)) {
    res.setHeader("Allow","GET, HEAD");
    res.statusCode = 405;
    return res.end();
  }
  const ok = await healthy();
  res.statusCode = ok ? 200 : 503;
  res.end(req.method === "HEAD" ? undefined : JSON.stringify({
    service: "outpost-server", status: ok ? "ok" : "unavailable", messaging: "disabled"
  }));
}
