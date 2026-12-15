import { describe, expect, it } from "vitest";
import { difficultyMix, displayName, filterQuestions, initialOf, nextToPractice, readHistory, stateOf, statusFrom, topicName, visibleCompanies } from "./model.ts";

describe("display names", () => {
  it("removes database suffixes and capitalises", () => {
    expect(displayName("accenture54")).toBe("Accenture");
    expect(displayName(undefined, "accenture54")).toBe("Accenture");
    expect(displayName("goldman-sachs")).toBe("Goldman Sachs");
    expect(displayName("amazon")).toBe("Amazon");
  });
  it("keeps names that are already written properly", () => {
    expect(displayName("McKinsey & Company")).toBe("McKinsey & Company");
    expect(displayName("Accenture")).toBe("Accenture");
  });
  it("treats short single words as acronyms and leaves digits that are part of a short name", () => {
    expect(displayName("tcs")).toBe("TCS");
    expect(displayName("ibm")).toBe("IBM");
    expect(displayName("3m")).toBe("3M");
  });
  it("falls back to the slug when the name is empty", () => expect(displayName("  ", "paypal")).toBe("Paypal"));
});

describe("search and sort", () => {
  const rows = [{ slug: "zoho", name: "Zoho", questionCount: 5 }, { slug: "accenture54", name: "accenture54", questionCount: 40 }, { slug: "amazon", questionCount: 40 }, { slug: "tcs", questionCount: 9 }];
  it("sorts A to Z by the name people see", () => expect(visibleCompanies(rows, "", "name").map((c) => c.slug)).toEqual(["accenture54", "amazon", "tcs", "zoho"]));
  it("sorts by question count, ties by name", () => expect(visibleCompanies(rows, "", "count").map((c) => c.slug)).toEqual(["accenture54", "amazon", "tcs", "zoho"]));
  it("searches the shown name and the slug, ignoring case", () => {
    expect(visibleCompanies(rows, "ACCEN", "name").map((c) => c.slug)).toEqual(["accenture54"]);
    expect(visibleCompanies(rows, "54", "name")).toHaveLength(1);
    expect(visibleCompanies(rows, "nothing", "name")).toEqual([]);
  });
  it("does not change the rows it is given", () => { const copy = [...rows]; visibleCompanies(rows, "", "count"); expect(rows).toEqual(copy); });
  it("files under the first letter of the shown name", () => expect(initialOf(rows[1]!)).toBe("A"));
});

describe("question status", () => {
  const rows = [
    { kind: "SUBMIT", verdict: "ACCEPTED", status: "COMPLETED", questionSlug: "a" },
    { kind: "SUBMIT", verdict: "WRONG_ANSWER", status: "COMPLETED", questionSlug: "b" },
    { kind: "RUN", verdict: "ACCEPTED", status: "COMPLETED", questionSlug: "c" },
    { kind: "SUBMIT", verdict: "ACCEPTED", status: "FAILED", questionSlug: "d" },
    { kind: "SUBMIT", verdict: "WRONG_ANSWER", status: "COMPLETED", questionSlug: "a" },
  ] as const;
  it("counts only graded submits: accepted is solved, other is attempted, runs and failures do not count", () => {
    const s = statusFrom(rows, true);
    expect([...s.solved]).toEqual(["a"]); expect([...s.attempted].sort()).toEqual(["a", "b"]);
  });
  it("claims 'new' only when the whole history was read", () => {
    expect(stateOf(statusFrom(rows, true), "z")).toBe("new");
    expect(stateOf(statusFrom(rows, false), "z")).toBe("unknown");
    expect(stateOf(statusFrom(rows, false), "a")).toBe("solved");
    expect(stateOf(statusFrom(rows, false), "b")).toBe("attempted");
    expect(stateOf(undefined, "a")).toBe("unknown");
  });
  it("reads pages until the total, and says when it stopped early", async () => {
    const pages = [[1, 2], [3, 4], [5]];
    const got = await readHistory(async (n) => ({ items: pages[n - 1] ?? [], total: 5 }));
    expect(got).toEqual({ rows: [1, 2, 3, 4, 5], complete: true });
    const capped = await readHistory(async () => ({ items: [1, 2], total: 100 }), 3);
    expect(capped.rows).toHaveLength(6); expect(capped.complete).toBe(false);
    expect(await readHistory(async () => ({ items: [], total: 0 }))).toEqual({ rows: [], complete: true });
  });
});

describe("question list", () => {
  const list = [{ slug: "a", difficulty: "EASY" }, { slug: "b", difficulty: "HARD" }, { slug: "c", difficulty: "EASY" }];
  const status = statusFrom([{ kind: "SUBMIT", verdict: "ACCEPTED", status: "COMPLETED", questionSlug: "a" }], true);
  it("practice goes to the first unsolved problem, else the first", () => {
    expect(nextToPractice(list, status)!.slug).toBe("b");
    expect(nextToPractice(list, undefined)!.slug).toBe("a");
    expect(nextToPractice(list.slice(0, 1), status)!.slug).toBe("a");
    expect(nextToPractice([], status)).toBeUndefined();
  });
  it("filters by difficulty and status together", () => {
    expect(filterQuestions(list, "EASY", "all", status).map((q) => q.slug)).toEqual(["a", "c"]);
    expect(filterQuestions(list, "EASY", "new", status).map((q) => q.slug)).toEqual(["c"]);
    expect(filterQuestions(list, "all", "solved", status).map((q) => q.slug)).toEqual(["a"]);
  });
  it("lists difficulty counts in order, only the reported ones", () => {
    expect(difficultyMix({ HARD: 2, EASY: 5 })).toEqual([{ level: "EASY", count: 5 }, { level: "HARD", count: 2 }]);
  });
  it("names a topic from the profile, else shows its slug", () => {
    expect(topicName([{ slug: "arrays", name: "Arrays" }], "arrays")).toBe("Arrays");
    expect(topicName(undefined, "dp")).toBe("dp");
  });
});
