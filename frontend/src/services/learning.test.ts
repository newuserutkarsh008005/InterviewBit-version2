import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { fetchQuestions, normalizeInterview, openInterview, type Interview } from "./learning.ts";

type Route = (url: string, init?: RequestInit) => { status?: number; body: unknown };
let calls: string[];
const serve = (route: Route) => vi.stubGlobal("fetch", vi.fn(async (url: string, init?: RequestInit) => {
  calls.push(`${init?.method ?? "GET"} ${url}`);
  const { status = 200, body } = route(url, init);
  return new Response(JSON.stringify(body), { status });
}));
beforeEach(() => { calls = []; });
afterEach(() => vi.unstubAllGlobals());

const q = (n: number) => ({ slug: `q${n}`, title: `Q${n}`, difficulty: "EASY", rating: 1000, topic: "arrays", statement: "s" });

describe("learning services", () => {
  it("pages through the bank and sends only the filters that are set", async () => {
    serve((url) => ({ body: { data: url.includes("page=1") ? Array.from({ length: 100 }, (_, i) => q(i)) : [q(100)] } }));
    const items = await fetchQuestions({ topic: "arrays", difficulty: undefined, search: "" });
    expect(items).toHaveLength(101);
    expect(calls[0]).toContain("topic=arrays");
    expect(calls[0]).not.toContain("difficulty");
    expect(calls[0]).not.toContain("search");
    expect(items[0]!.topic).toEqual({ name: "arrays" }); // older servers send topic as text
  });

  it("resolves a creation conflict to the interview already open", async () => {
    serve((url) => (url.endsWith("/auth/csrf") ? { body: { data: { csrfToken: "t" } } } : { status: 409, body: { error: { code: "ACTIVE_INTERVIEW_EXISTS", message: "open" } } }));
    expect(await openInterview({ mode: "STRESS" }, async () => ({ id: "open-1" }))).toBe("open-1");
    await expect(openInterview({ mode: "STRESS" }, async () => undefined)).rejects.toThrow("open");
  });

  it("creates when nothing is open", async () => {
    serve((url) => (url.endsWith("/auth/csrf") ? { body: { data: { csrfToken: "t" } } } : { body: { data: { id: "new-1" } } }));
    expect(await openInterview({ mode: "ADAPTIVE", durationSec: 1800 }, async () => undefined)).toBe("new-1");
    expect(calls.some((c) => c.startsWith("POST") && c.endsWith("/interviews"))).toBe(true);
  });

  it("keeps unreached questions unnamed and normalises the rest", () => {
    const row = { questions: [{ id: "a", position: 1, status: "PENDING" }, { id: "b", position: 2, status: "IN_PROGRESS", question: { ...q(1), visibleTests: [{ stdin: [1, 2] }] } }] } as unknown as Interview;
    const out = normalizeInterview(row);
    expect(out.questions[0]!.question).toBeUndefined();
    expect(out.questions[1]!.question!.visibleTests![0]!.stdin).toBe("[1,2]");
  });
});
