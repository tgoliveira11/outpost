// Package provenance is verified separately. Activation requires separate approval after G2.
export function activationApproved() { return false; }
export function centralAuthEnabled() { return process.env.OUTPOST_CENTRAL_AUTH === "enabled"; }

// Keep diagnostics local to the process. Nothing identifying the failed gate
// is attached to the error or returned to API consumers.
const reasons = new WeakMap();
function refuse(reason) {
  const error = new Error("unavailable");
  reasons.set(error, reason);
  throw error;
}
export function activationDenial(error) { return reasons.get(error); }

export function requireApiKeys(apiKeysEnabled) {
  if (!centralAuthEnabled()) refuse("host");
  if (apiKeysEnabled !== true) refuse("module");
  if (!activationApproved()) refuse("release");
}

// The published methods can be present even when the service is disabled.
export function requirePublishedKeys(apiKeyService) {
  if (apiKeyService?.isEnabled?.() !== true) refuse("service");
}

// This exception grants no general API access. Recovery evidence is pinned
// by the release operator and removed on rollback or key rotation.
export function showcaseActivation(keyId) {
  return process.env.VERCEL_ENV === "production" &&
    process.env.VERCEL_PROJECT_ID === "prj_0zkKIErG8DPoqUAqwQsy564kKST3" &&
    process.env.OUTPOST_SHOWCASE_MAIL === "enabled" &&
    typeof keyId === "string" && /^v[1-9]\d*-[a-f0-9]{64}$/.test(keyId) &&
    process.env.SHOWCASE_RECOVERY_KEY_ID === keyId;
}
