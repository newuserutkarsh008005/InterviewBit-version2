import { describe, expect, it } from "vitest";
import { APPS, appForPath, canOpen, visibleApps } from "./apps.ts";

describe("admin-only apps in the one registry", () => {
  const admin = APPS.find((a) => a.id === "admin")!;
  it("registers Admin Console once, requiring the ADMIN role", () => {
    expect(APPS.filter((a) => a.id === "admin")).toHaveLength(1);
    expect(admin.requires).toBe("ADMIN"); expect(admin.path).toBe("/admin");
    expect(appForPath("/admin/users")?.id).toBe("admin");
  });
  it("offers it to an admin only", () => {
    expect(canOpen(admin, { role: "ADMIN" })).toBe(true);
    for (const user of [null, undefined, {}, { role: "CANDIDATE" }, { role: "INSTITUTION" }, { role: "EMPLOYER" }, { role: "admin" }]) expect(canOpen(admin, user)).toBe(false);
  });
  it("hides it from every launcher list for everyone else, and leaves all other apps alone", () => {
    expect(visibleApps(null).some((a) => a.id === "admin")).toBe(false);
    expect(visibleApps({ role: "CANDIDATE" })).toHaveLength(APPS.length - 1);
    expect(visibleApps({ role: "ADMIN" })).toEqual(APPS);
    for (const a of APPS.filter((x) => !x.requires)) expect(canOpen(a, null)).toBe(true);
  });
});
