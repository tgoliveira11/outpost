import assert from "node:assert/strict";
import { copyFileSync, readFileSync, writeFileSync } from "node:fs";

export function assembleDiscovery(root) {
  copyFileSync(new URL("./discovery.ts", import.meta.url), root + "modules/public/discovery.ts");
  for (const name of ["llms", "llms-full"]) {
    const route = root + "app/" + name + ".txt/route.ts";
    const original = readFileSync(route, "utf8");
    assert(original.includes("return discoveryRequest(render, request?.signal);"));
    assert(original.includes("listPublishedPostsForFeed(500)"));
    assert(original.includes(name === "llms" ? "buildLlmsTxt" : "buildLlmsFullTxt"));
    writeFileSync(route, `import { discoveryResponse } from "@/modules/public/discovery";

export const dynamic = "force-dynamic";
export function GET(request?: Request) {
  return discoveryResponse(${name === "llms-full"}, request?.signal ?? new AbortController().signal);
}
`);
  }
}
