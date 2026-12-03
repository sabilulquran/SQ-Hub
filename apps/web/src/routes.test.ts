import { describe, expect, it } from "vitest";

import { adminPath, resolveHubRoute } from "@/routes";

describe("SQ Hub route resolver", () => {
  it("maps the accepted navigation contract without inventing application detail routes", () => {
    expect(resolveHubRoute("/")).toBe("home");
    expect(resolveHubRoute("/apps")).toBe("apps");
    expect(resolveHubRoute("/account")).toBe("account");
    expect(resolveHubRoute("/admin")).toBe("admin");
    expect(resolveHubRoute("/admin/audit")).toBe("admin");
    expect(resolveHubRoute("/apps/hcis")).toBe("not-found");
    expect(resolveHubRoute("/help")).toBe("not-found");
  });

  // Audit 2026-12-02 R041/R049: a mistyped admin address used to show the registry silently.
  it("knows only the Admin SQ pages that exist, with or without a trailing slash", () => {
    expect(resolveHubRoute("/admin/lifecycle/")).toBe("admin");
    expect(adminPath("/admin/lifecycle/")).toBe("/admin/lifecycle");
    expect(adminPath("/admin/")).toBe("/admin");
    expect(resolveHubRoute("/admin/tidak-ada")).toBe("not-found");
    expect(resolveHubRoute("/admin/access/extra")).toBe("not-found");
    expect(adminPath("/admin/tidak-ada")).toBeNull();
  });
});
