import { describe, expect, it } from "vitest";
import { APPS } from "../desktop/apps.ts";
import { APP_GUIDE, buildTour, outline } from "./guide.ts";

describe("site tour", () => {
  const tour = buildTour();
  const toured = tour.flatMap((s) => (s.kind === "apps" ? s.apps : []));

  it("covers every registered app exactly once, so a new app cannot be left out", () => {
    expect(toured.map((t) => t.app.id).sort()).toEqual(APPS.map((a) => a.id).sort());
  });
  it("explains every app in its own words, with something to try", () => {
    for (const app of APPS) {
      expect(APP_GUIDE[app.id], app.id).toBeDefined();
      expect(APP_GUIDE[app.id]!.what.length, app.id).toBeGreaterThan(20);
      expect(APP_GUIDE[app.id]!.tryIt.length, app.id).toBeGreaterThan(5);
    }
    expect(Object.keys(APP_GUIDE).filter((id) => !APPS.some((a) => a.id === id))).toEqual([]);
  });
  it("takes names and icons from the registry, not a copy", () => {
    for (const t of toured) expect(t.app).toBe(APPS.find((a) => a.id === t.app.id));
  });
  it("starts with a welcome and the desktop basics and ends with a finish", () => {
    expect(tour.map((s) => s.kind)).toEqual(["welcome", "desktop", "apps", "apps", "apps", "apps", "apps", "apps", "finish"]);
    expect(tour.slice(2, 8).map((s) => s.title)).toEqual(["Workspace", "Coding", "Learning", "Interviews & Career", "Intelligence & Performance", "System"]);
  });
  it("falls back to the registry's one-liner for an app with no written guide", () => {
    const extra: (typeof APPS)[number] = { id: "newthing", label: "New Thing", icon: "code", path: "/n", prefixes: ["/n"], about: "Does a thing" };
    const t = buildTour([...APPS, extra]);
    const last = t.at(-2)!;
    expect(last.kind === "apps" && last.title).toBe("More");
    expect(last.kind === "apps" && last.apps[0]!.what).toBe("Does a thing");
  });
  it("gives every step a title for the contents list, in order", () => {
    expect(outline(tour).map((o) => o.index)).toEqual(tour.map((_, i) => i));
    expect(outline(tour).every((o) => o.title.length > 0)).toBe(true);
  });
});
