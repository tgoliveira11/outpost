import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";

const source = readFileSync(new URL("../../docs/discovery/OUTPOST-DISC-001/contracts/mcp-tools.json", import.meta.url));
if (createHash("sha256").update(source).digest("hex") !==
    "27484bcb4e6906cde3a0cb2e29afc041bc543f404afdd1a94cfab1f108354a1c") {
  throw new Error("MCP tool contract requires review");
}
function freeze(value) {
  if (value && typeof value === "object") {
    Object.values(value).forEach(freeze);
    Object.freeze(value);
  }
  return value;
}
export const definitions = freeze(JSON.parse(source));

const formats = {
  uuid: v => /^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/i.test(v),
  email: v => /^[^@\s,;<>]+@[^@\s,;<>]+\.[^@\s,;<>]+$/.test(v),
  "date-time": v => /^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d(?:\.\d+)?(?:Z|[+-]\d\d:\d\d)$/.test(v)
    && Number.isFinite(Date.parse(v)),
};

// Only the keywords used by the pinned document. Recheck on digest change.
export function matches(s, v) {
  if (s.not && matches(s.not, v)) return false;
  if (s.oneOf) return s.oneOf.filter(branch => matches(branch, v)).length === 1;
  if (s.anyOf && !s.anyOf.some(branch => matches(branch, v))) return false;
  if (s.required && (!v || !s.required.every(key => Object.hasOwn(v, key)))) return false;
  if (Object.hasOwn(s, "const") && s.const !== v) return false;
  if (s.enum && !s.enum.includes(v)) return false;
  switch (s.type) {
    case undefined: return true;
    case "boolean": return typeof v === "boolean";
    case "integer": return Number.isSafeInteger(v) && !(v < s.minimum || v > s.maximum);
    case "array": return Array.isArray(v) && !(v.length > s.maxItems) && v.every(x => matches(s.items,x));
    case "string": {
      if (typeof v !== "string" || /[\uD800-\uDFFF]/u.test(v)) return false;
      const size = [...v].length;
      return !(size < s.minLength || size > s.maxLength)
        && (!s.pattern || new RegExp(s.pattern,"u").test(v))
        && (!s.format || formats[s.format](v));
    }
    case "object": {
      if (!v || typeof v !== "object" || Array.isArray(v)) return false;
      const keys = Object.keys(v);
      return !(keys.length > s.maxProperties) && keys.every(key => {
        if (key === "prototype" || Object.hasOwn(Object.prototype,key)) return false;
        if (s.propertyNames && !matches(s.propertyNames,key)) return false;
        const child = s.properties?.[key] ?? s.additionalProperties;
        return !!child && matches(child,v[key]);
      });
    }
    default: return false;
  }
}
