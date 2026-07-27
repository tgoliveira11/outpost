import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import {
  AdminConfigLoadBoundary,
  type AdminConfigLoadState,
} from "../src/modules/ui/pages/admin/admin-config-page.js";

function renderState(state: AdminConfigLoadState): string {
  return renderToStaticMarkup(
    AdminConfigLoadBoundary({
      state,
      onRetry: vi.fn(),
      children: (configKeys) =>
        createElement("div", { "data-testid": "config-table" }, `CONFIG_TABLE:${configKeys.length}`),
    }),
  );
}

describe("AdminConfigLoadBoundary", () => {
  it("renders only the loading state while configuration is pending", () => {
    const html = renderState({ status: "pending" });

    expect(html).toContain("Loading config");
    expect(html).not.toContain("CONFIG_TABLE");
    expect(html).not.toContain("Retry");
  });

  it("renders an actionable error without a false empty configuration table", () => {
    const html = renderState({ status: "error", message: "Failed to load configuration." });

    expect(html).toContain("Failed to load configuration.");
    expect(html).toContain("Retry");
    expect(html).not.toContain("CONFIG_TABLE");
  });

  it("renders the ready content, including a legitimately empty configuration", () => {
    const html = renderState({ status: "ready", configKeys: [] });

    expect(html).toContain("CONFIG_TABLE:0");
    expect(html).not.toContain("Loading config");
    expect(html).not.toContain("Retry");
  });
});
