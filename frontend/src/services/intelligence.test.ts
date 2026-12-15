import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { endFocusSession, getAccountStatistics, getPath, getRevision, markRevised, explain, getActivity, getFocusAnalytics, getRecommendations, getServerInsights, getSignals, getTrends, reasonParts, review, startFocusSession } from "./intelligence.ts";

let calls: Array<{ method: string; url: string; body: any; headers: Record<string, string> }>;
const serve = (route: (url: string, method: string) => { status?: number; body: unknown }) => vi.stubGlobal("fetch", vi.fn(async (url: string, init?: RequestInit) => {
  const method = init?.method ?? "GET";
  calls.push({ method, url, body: init?.body ? JSON.parse(String(init.body)) : null, headers: (init?.headers ?? {}) as Record<string, string> });
  if (url.endsWith("/auth/csrf")) return new Response(JSON.stringify({ data: { csrfToken: "tok" } }));
  const { status = 200, body } = route(url, method);
  return new Response(JSON.stringify(body), { status });
}));
beforeEach(() => { calls = []; });
afterEach(() => vi.unstubAllGlobals());

describe("AI calls", () => {
  it("send the kind, context and question with a CSRF token, and return only the server's text", async () => {
    serve(() => ({ body: { data: { kind: "hint", explanation: "Try a map.", deterministicVerdict: false } } }));
    const r = await explain({ kind: "hint", context: "ctx", question: "q" });
    expect(r.explanation).toBe("Try a map.");
    const sent = calls.find((c) => c.url.endsWith("/ai/explain"))!;
    expect(sent.method).toBe("POST");
    expect(sent.body).toEqual({ kind: "hint", context: "ctx", question: "q" });
    expect(sent.headers["x-csrf-token"]).toBe("tok");
  });
  it("surface the server's refusal code so the panel can say AI is off", async () => {
    serve(() => ({ status: 503, body: { error: { code: "AI_DISABLED", message: "AI assistance is disabled" } } }));
    await expect(review({ language: "python", sourceCode: "x", statement: "" })).rejects.toMatchObject({ status: 503, code: "AI_DISABLED" });
  });
});

describe("intelligence calls", () => {
  it("unwrap the lists and tolerate a server that omits them", async () => {
    serve((url) => ({ body: { data: url.includes("skill-dna") ? {} : url.includes("trends") ? { timezone: "UTC" } : url.includes("insights") ? { insights: [{ type: "weakness", message: "m", evidence: { n: 1 } }] } : { policy: "p", targetRating: 1000 } } }));
    expect(await getSignals()).toEqual([]);
    expect(await getTrends()).toMatchObject({ weeks: [], rating: [] });
    expect(await getServerInsights()).toHaveLength(1);
    expect(await getRecommendations()).toMatchObject({ questions: [], focusAreas: [] });
  });
  it("ask for the number of weeks they need", async () => {
    serve(() => ({ body: { data: { weeks: [], rating: [] } } }));
    await getTrends(8);
    expect(calls.at(-1)!.url).toContain("weeks=8");
  });
  it("explain a recommendation using only the flags the server sent", () => {
    expect(reasonParts({ seenBefore: false, targetsWeakArea: true, ratingDistance: 1 }, 1200)).toEqual(["You have not seen it before", "It targets a topic or pattern you solve less than 60% of the time", "Its rating is 1 point from your target of 1200"]);
    expect(reasonParts({ seenBefore: true })).toEqual(["You have seen it before"]);
    expect(reasonParts(null)).toEqual([]);
    expect(reasonParts("surprise")).toEqual([]);
  });
});

describe("focus calls", () => {
  it("start with the planned length and optional task, and end with a verb", async () => {
    serve(() => ({ body: { data: { id: "f1", status: "ACTIVE", plannedSec: 1500, label: "x", questionSlug: null, startedAt: "t", endedAt: null, elapsedSec: 0 } } }));
    await startFocusSession({ plannedSec: 1500, label: "x" });
    await endFocusSession("f1", "complete");
    expect(calls.filter((c) => c.method === "POST" && !c.url.endsWith("csrf")).map((c) => [c.url, c.body])).toEqual([["/api/v1/focus/sessions", { plannedSec: 1500, label: "x" }], ["/api/v1/focus/sessions/f1/complete", null]]);
  });
  it("tolerate missing day lists", async () => {
    serve(() => ({ body: { data: { windowDays: 30, completed: 1 } } }));
    expect((await getFocusAnalytics()).days).toEqual([]);
  });
});

describe("recent activity", () => {
  const row = (id: string) => ({ id, kind: "SUBMIT", verdict: "ACCEPTED" });
  it("merges practice and interview rows and tags their source", async () => {
    serve((url) => ({ body: { data: { items: [row(url.includes("practice") ? "p" : "i")], page: 1, limit: 100, total: 7 } } }));
    const a = await getActivity();
    expect(a.rows.map((r) => [r.id, r.source])).toEqual([["p", "practice"], ["i", "interview"]]);
    expect(a.practiceTotal).toBe(7);
  });
  it("reports a source it could not load, but still serves the other", async () => {
    serve((url) => (url.includes("practice") ? { status: 503, body: { error: { code: "FEATURE_UNAVAILABLE", message: "needs a migration" } } } : { body: { data: { items: [row("i")], page: 1, limit: 100, total: 1 } } }));
    const a = await getActivity();
    expect(a.rows).toHaveLength(1);
    expect(a.notes[0]).toContain("needs a migration");
    expect(a.practiceTotal).toBeNull();
  });
  it("fails when neither source loads", async () => {
    serve(() => ({ status: 500, body: { error: { code: "X", message: "down" } } }));
    await expect(getActivity()).rejects.toThrow("down");
  });
});

describe("revision, path and account calls", () => {
  it("read the revision queue and tolerate missing lists", async () => {
    serve(() => ({ body: { data: { policy: "revision-v1.0" } } }));
    expect(await getRevision()).toMatchObject({ due: [], upcoming: [], intervalsDays: [] });
  });
  it("mark a problem revised with a POST to its slug", async () => {
    serve(() => ({ body: { data: { slug: "two sum", revisions: 2, lastRevisedAt: "t" } } }));
    await markRevised("two sum");
    const sent = calls.find((c) => c.method === "POST" && !c.url.endsWith("csrf"))!;
    expect(sent.url).toBe("/api/v1/practice/revision/two%20sum");
    expect(sent.headers["x-csrf-token"]).toBe("tok");
  });
  it("read the learning path and keep the server's order", async () => {
    serve(() => ({ body: { data: { policy: "path-v1.0", order: "o", steps: [{ order: 1, status: "weak", pattern: { id: "pattern:a", slug: "a", name: "A" }, topic: "t", evidence: "e", remaining: 2 }, { order: 2, status: "new", pattern: { id: "pattern:b", slug: "b", name: "B" }, topic: "t", evidence: "e", remaining: 1, nextQuestions: [{ slug: "q" }] }] } } }));
    const path = await getPath();
    expect(path.steps.map((s) => s.pattern.slug)).toEqual(["a", "b"]);
    expect(path.steps[0]!.nextQuestions).toEqual([]);
  });
  it("read interview counts by status from the account statistics", async () => {
    serve(() => ({ body: { data: { rating: 1200 } } }));
    expect((await getAccountStatistics()).interviews).toEqual({});
  });
});
