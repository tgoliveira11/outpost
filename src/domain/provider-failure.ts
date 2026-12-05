/**
 * Classifies a thrown value by the public provider-failure pair.
 * This module is not on the package barrel.
 *
 * Permanent only when errorClass === "permanent" and code === "provider_permanent".
 * Transient only when errorClass === "transient" and code === "provider_transient".
 * One field, a mismatched pair, a plain Error, null, or a non-object is neither.
 */

/** "permanent", "transient", or unrecognized. */
export function classifyProviderFailure(err: unknown): "permanent" | "transient" | undefined {
  if (typeof err !== "object" || err === null) return undefined;
  const errorClass = (err as { errorClass?: unknown }).errorClass;
  const code = (err as { code?: unknown }).code;
  if (errorClass === "permanent" && code === "provider_permanent") return "permanent";
  if (errorClass === "transient" && code === "provider_transient") return "transient";
  return undefined;
}
