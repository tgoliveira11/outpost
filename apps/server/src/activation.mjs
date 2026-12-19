// Package provenance is verified separately. Activation still needs G2 acceptance.
export function activationApproved() { return false; }

export function requireApiKeys(apiKeysEnabled) {
  if (process.env.OUTPOST_CENTRAL_AUTH !== "enabled" || apiKeysEnabled !== true ||
      !activationApproved()) throw new Error("unavailable");
}
