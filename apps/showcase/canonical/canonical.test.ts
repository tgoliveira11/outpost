import { expect, it } from "vitest";
import { articleCanonical } from "./canonical";
import { origin as site } from "@/outpost/guides";

it("follows slug changes without storing an automatic override", () => {
  expect(articleCanonical(site + "/", "one", null)).toEqual({
    automatic: site + "/blog/one", effective: site + "/blog/one", mode: "Automatic",
  });
  expect(articleCanonical(site, "two", "").effective).toBe(site + "/blog/two");
  expect(articleCanonical(site, "").effective).toBe("");
});

it("preserves custom destinations and matches public SEO fallback for invalid overrides", () => {
  const original = "https://elsewhere.example/original?lang=en";
  for (const slug of ["one", "two"]) {
    expect(articleCanonical(site, slug, original + "#section")).toEqual({
      automatic: site + "/blog/" + slug, effective: original, mode: "Custom",
    });
    for (const bad of ["//elsewhere", "data:text/html,x", "https://name:pass@example.org"]) {
      expect(articleCanonical(site, slug, bad).effective).toBe(site + "/blog/" + slug);
    }
  }
});
