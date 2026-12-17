import { describe, expect, it } from "vitest";
import { caseText, contestProblems, movePick, parseCaseValue, picksProblem, slugify, toIso, buildAlerts, conversion, retentionPercent, sum, rangeToDates, clampPage, compact, csvName, diffJson, formatDelta, GROUPS, pageCount, sectionOf, SECTIONS, showing, validateReason } from "./logic.ts";

describe("reason validation", () => {
  it("refuses empty, blank and too-short reasons with a message", () => {
    for (const r of ["", "   ", "\n\t"]) expect(validateReason(r)).toEqual({ ok: false, message: "A reason is required." });
    expect(validateReason("abcd")).toMatchObject({ ok: false }); expect(validateReason("abcd").message).toContain("4 so far");
  });
  it("counts the trimmed text and accepts 5 to 1000 characters", () => {
    expect(validateReason("  abcd  ").ok).toBe(false);
    expect(validateReason("abcde").ok).toBe(true);
    expect(validateReason("x".repeat(1000)).ok).toBe(true);
    expect(validateReason("x".repeat(1001))).toMatchObject({ ok: false });
  });
});

describe("paging", () => {
  it("rounds up and never goes below one page", () => { expect(pageCount(0, 20)).toBe(1); expect(pageCount(41, 20)).toBe(3); expect(pageCount(40, 20)).toBe(2); });
  it("clamps a page into range", () => { expect(clampPage(9, 41, 20)).toBe(3); expect(clampPage(0, 41, 20)).toBe(1); });
  it("describes what is shown", () => { expect(showing(2, 20, 45, 20)).toBe("21–40 of 45"); expect(showing(1, 20, 0, 0)).toBe("0 results"); });
});

describe("change since the previous period", () => {
  it("gives a signed percentage", () => { expect(formatDelta(150, 100)).toEqual({ text: "+50% vs previous", direction: "up" }); expect(formatDelta(50, 100).direction).toBe("down"); expect(formatDelta(103, 100).text).toBe("+3.0% vs previous"); });
  it("does not invent a percentage without a baseline", () => {
    expect(formatDelta(5, null).direction).toBe("none"); expect(formatDelta(5, undefined).direction).toBe("none");
    expect(formatDelta(5, 0)).toEqual({ text: "Up from 0", direction: "up" }); expect(formatDelta(0, 0).direction).toBe("flat");
  });
  it("formats big numbers compactly and small ones in full", () => { expect(compact(1234)).toBe("1,234"); expect(compact(25_000)).toBe("25K"); });
});

describe("before and after", () => {
  it("lists added, removed and changed fields with dotted paths", () => {
    const c = diffJson({ a: 1, b: { c: 2, d: 3 }, gone: true }, { a: 1, b: { c: 9, d: 3 }, extra: "x" });
    expect(c).toEqual([
      { path: "b.c", kind: "changed", before: 2, after: 9 },
      { path: "extra", kind: "added", after: "x" },
      { path: "gone", kind: "removed", before: true },
    ]);
  });
  it("finds nothing when they match, and treats arrays as one value", () => {
    expect(diffJson({ a: [1, 2] }, { a: [1, 2] })).toEqual([]);
    expect(diffJson({ a: [1, 2] }, { a: [1, 3] })).toEqual([{ path: "a", kind: "changed", before: [1, 2], after: [1, 3] }]);
  });
  it("handles a missing side (a create or a delete)", () => {
    expect(diffJson(null, { role: "ADMIN" })).toEqual([{ path: "(value)", kind: "added", after: { role: "ADMIN" } }]);
    expect(diffJson({ role: "ADMIN" }, null)).toEqual([{ path: "(value)", kind: "removed", before: { role: "ADMIN" } }]);
    expect(diffJson(null, null)).toEqual([]);
  });
});

describe("sections", () => {
  it("has the eleven sections, each once, in three groups", () => {
    expect(SECTIONS.map((s) => s.id).sort()).toEqual(["ai", "announcements", "audit", "companies", "content", "contests", "failures", "overview", "questions", "site", "users"]);
    expect(GROUPS.map((g) => g.group)).toEqual(["Monitor", "Operate", "Platform"]);
  });
  it("falls back to Overview for an unknown section", () => { expect(sectionOf("nope").id).toBe("overview"); expect(sectionOf(undefined).id).toBe("overview"); expect(sectionOf("users").id).toBe("users"); });
  it("names a CSV with the date", () => expect(csvName("audit-log", new Date("2026-12-16T10:00:00Z"))).toBe("audit-log-2026-12-16.csv"));
});

describe("range to dates", () => {
  const now = new Date("2026-12-16T12:00:00.000Z");
  it("counts a preset back from now", () => { expect(rangeToDates({ preset: "24h" }, now)).toEqual({ from: "2026-12-15T12:00:00.000Z", to: "2026-12-16T12:00:00.000Z" }); expect(rangeToDates({ preset: "7d" }, now).from).toBe("2026-12-09T12:00:00.000Z"); });
  it("covers whole days for a custom range", () => expect(rangeToDates({ from: "2026-12-01", to: "2026-12-03" })).toEqual({ from: "2026-12-01T00:00:00.000Z", to: "2026-12-03T23:59:59.999Z" }));
});

describe("funnels and retention", () => {
  it("shows each step against the first and the one before", () => {
    const c = conversion([{ label: "Visit", count: 200 }, { label: "Sign up", count: 50 }, { label: "Submit", count: 10 }]);
    expect(c[0]).toMatchObject({ ofFirst: 1, ofPrevious: null }); expect(c[1]).toMatchObject({ ofFirst: 0.25, ofPrevious: 0.25 }); expect(c[2]).toMatchObject({ ofFirst: 0.05, ofPrevious: 0.2 });
  });
  it("gives no percentage from a zero", () => { const c = conversion([{ label: "a", count: 0 }, { label: "b", count: 0 }]); expect(c[1]).toMatchObject({ ofFirst: null, ofPrevious: null }); });
  it("turns retention counts into shares, and an empty cohort into nulls", () => { expect(retentionPercent({ size: 10, retained: [10, 4, 1] })).toEqual([1, 0.4, 0.1]); expect(retentionPercent({ size: 0, retained: [0, 0] })).toEqual([null, null]); });
});

describe("alerts", () => {
  it("raises only what the data shows", () => {
    expect(buildAlerts({})).toEqual([]);
    const a = buildAlerts({ failures: 3, switchesOff: ["Voice interviews"], slowRoutes: [{ route: "/a", p95: 2000, errorRate: 0 }, { route: "/b", p95: 100, errorRate: 0.1 }, { route: "/c", p95: 100, errorRate: 0.001 }] });
    expect(a.map((x) => x.id)).toEqual(["failures", "off:Voice interviews", "slow:/a", "err:/b"]);
    expect(a.find((x) => x.id === "err:/b")!.tone).toBe("bad");
  });
  it("sums a series", () => expect(sum([{ value: 1 }, { value: 4 }])).toBe(5));
});

describe("contest form", () => {
  const now = new Date("2026-12-16T12:00:00Z");
  const ok = { title: "Acme contest", slug: "acme-1", startsAt: "2026-12-20T10:00:00Z", endsAt: "2026-12-20T14:00:00Z", durationMin: 120, problemCount: 5 };
  it("accepts a good form", () => expect(contestProblems(ok, now)).toEqual([]));
  it("catches an end before the start, a too-long duration and a past window", () => {
    expect(contestProblems({ ...ok, endsAt: "2026-12-20T09:00:00Z" }, now)).toContain("The end must be after the start.");
    expect(contestProblems({ ...ok, durationMin: 300 }, now)).toContain("The duration cannot be longer than the contest window.");
    expect(contestProblems({ ...ok, startsAt: "2026-12-01T10:00:00Z", endsAt: "2026-12-01T14:00:00Z" }, now)).toContain("The window has already passed.");
  });
  it("catches missing fields, bad slugs and bad counts", () => {
    expect(contestProblems({ ...ok, title: "  " }, now)).toContain("Add a title."); expect(contestProblems({ ...ok, startsAt: "" }, now)).toContain("Choose a start time.");
    expect(contestProblems({ ...ok, slug: "Bad Slug" }, now)[0]).toContain("slug"); expect(contestProblems({ ...ok, durationMin: 2 }, now)).toContain("Duration must be 5 to 480 minutes.");
    expect(contestProblems({ ...ok, problemCount: 1 }, now)).toContain("Choose 2 to 10 problems."); expect(contestProblems({ ...ok, problemCount: 11 }, now)).toContain("Choose 2 to 10 problems.");
  });
  it("makes a slug the server accepts", () => { expect(slugify("Acme Corp — Round #1!")).toBe("acme-corp-round-1"); expect(slugify("  ")).toBe(""); expect(slugify("x".repeat(150))).toHaveLength(100); });
  it("turns a local date into an instant", () => { expect(toIso("2026-12-20T10:00")).toMatch(/^2026-12-20T/); expect(toIso("nope")).toBe(""); });
});

describe("problem list", () => {
  it("moves a problem and stops at the ends", () => { expect(movePick(["a", "b", "c"], 1, -1)).toEqual(["b", "a", "c"]); expect(movePick(["a", "b", "c"], 0, -1)).toEqual(["a", "b", "c"]); expect(movePick(["a", "b", "c"], 2, 1)).toEqual(["a", "b", "c"]); });
  it("refuses an empty, duplicated, oversized or badly scored list", () => {
    expect(picksProblem([])).toContain("at least one"); expect(picksProblem([{ questionSlug: "a", points: 100 }, { questionSlug: "a", points: 100 }])).toContain("only once");
    expect(picksProblem(Array.from({ length: 21 }, (_, i) => ({ questionSlug: `q${i}`, points: 1 })))).toContain("at most 20"); expect(picksProblem([{ questionSlug: "a", points: 0 }])).toContain("Points");
    expect(picksProblem([{ questionSlug: "a", points: 100 }, { questionSlug: "b", points: 200 }])).toBe("");
  });
});

describe("test case text", () => {
  it("reads JSON when it is JSON and keeps other text as is", () => { expect(parseCaseValue("[1,2]")).toEqual({ value: [1, 2], json: true }); expect(parseCaseValue("hello")).toEqual({ value: "hello", json: false }); expect(parseCaseValue("5")).toEqual({ value: 5, json: true }); });
  it("shows a value for editing", () => { expect(caseText("abc")).toBe("abc"); expect(caseText([1])).toBe("[\n  1\n]"); });
});
