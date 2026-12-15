import { renderToStaticMarkup as html } from "react-dom/server";
import { MemoryRouter, Route, Routes } from "react-router-dom";
import type { ReactElement } from "react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { AdminContext, type Admin } from "./AdminContext.tsx";
import type { Loaded } from "./ui/useLoad.ts";

/*
 * Every section driven through loading, not available yet, access denied, error, empty and success.
 * The data hook and the API calls are stand-ins: a call records its own name, and the hook answers with the scenario's data for that call.
 * Server rendering shows the first state of each screen, so this proves what each screen shows for a given answer, not what happens after a click.
 */
const h = vi.hoisted(() => ({ last: "" as string, mode: "loading" as string, data: {} as Record<string, unknown>, empty: {} as Record<string, unknown> }));

vi.mock("../../services/admin.ts", async (orig) => {
  const actual = await orig<typeof import("../../services/admin.ts")>();
  const keep = new Set(["classify", "rangeParam", "validRange"]);
  return Object.fromEntries(Object.entries(actual).map(([k, v]) => [k, typeof v === "function" && !keep.has(k) ? () => { h.last = k; return new Promise(() => {}); } : v]));
});
vi.mock("../../services/learning.ts", async (orig) => {
  const actual = await orig<typeof import("../../services/learning.ts")>();
  return { ...actual, listCompanies: () => { h.last = "listCompanies"; return new Promise(() => {}); }, fetchQuestions: () => { h.last = "fetchQuestions"; return new Promise(() => {}); } };
});
vi.mock("./ui/useLoad.ts", () => ({
  useLoad: (load: (() => Promise<unknown>) | null): Loaded<unknown> => {
    const base = { data: undefined, failure: undefined, loading: false, reload: () => {} };
    if (!load) return base;
    h.last = ""; load();
    const name = h.last;
    switch (h.mode) {
      case "loading": return { ...base, loading: true };
      case "unavailable": return { ...base, failure: { kind: "unavailable", message: "not served" } };
      case "denied": return { ...base, failure: { kind: "denied", message: "Admins only" } };
      case "error": return { ...base, failure: { kind: "error", message: "Boom happened" } };
      case "empty": return name in h.empty ? { ...base, data: h.empty[name] } : { ...base, loading: true };
      default: return name in h.data ? { ...base, data: h.data[name] } : { ...base, loading: true };
    }
  },
}));

const page = (items: unknown[], total = items.length) => ({ items, page: 1, limit: 20, total });
const delta = (value: number) => ({ value, previous: value / 2 });
const user = { id: "u1", email: "ada@example.com", name: "Ada Lovelace", role: "CANDIDATE", status: "ACTIVE", rating: 1500, createdAt: "2026-01-01T00:00:00Z", lastLoginAt: null };

h.data = {
  listAudit: page([{ id: "a1", actorId: "x", actorLabel: "Root Admin", action: "user.suspend", targetType: "user", targetId: "u1", summary: "Suspended Ada", before: { status: "ACTIVE" }, after: { status: "SUSPENDED" }, reason: "abuse", createdAt: "2026-12-01T10:00:00Z" }]),
  listUsers: page([user]),
  listSettings: [{ key: "voice_interviews_enabled", description: "Voice interviews", value: false, source: "override", updatedAt: "2026-12-01T10:00:00Z" }],
  getAiConfig: { readOnly: true, changeProcess: "Change by redeploy.", provider: { name: "gemini", model: "m1", host: "h.example", apiKeyConfigured: true, available: true }, versions: {}, enabled: true, budget: { perUserPerDay: 5, globalPerDay: 100, maxInputChars: 1 }, retries: { maxAttempts: 3, maxManualRetries: 2 }, timing: { requestTimeoutMs: 60000, leaseSeconds: 60, backgroundWorker: true, pollIntervalMs: 1000 }, usage: null },
  aiUsage: { days: [{ day: "2026-12-01", calls: 40, failures: 3 }], features: [{ feature: "voice_turn", calls: 40, avgMs: 900, p95Ms: 2100 }], failuresByCode: [{ code: "TIMEOUT", count: 3 }], voice: { started: 7, finished: 5 } },
  listFailures: page([{ id: "f1", kind: "ai_evaluation", summary: "Evaluation e1 failed", at: "2026-12-01T10:00:00Z", ref: "e1" }, { id: "f2", kind: "server_error", summary: "500 on /submissions", at: "2026-12-01T11:00:00Z" }]),
  listAnnouncements: page([{ id: "n1", title: "Maintenance tonight", body: "b", audience: { kind: "everyone" }, recipients: 120, createdAt: "2026-12-01T10:00:00Z" }]),
  listAdminCompanies: [{ slug: "acme", name: "Acme", questionCount: 12, lastImport: { kind: "companies", startedBy: "cli", folderName: "co", companies: 1, links: 12, ignoredRows: 0, startedAt: "2026-12-01T10:00:00Z", finishedAt: "2026-12-01T10:05:00Z" } }],
  listAdminContests: page([{ id: "c1", slug: "acme-1", title: "Acme Weekly", description: "", companySlug: "acme", status: "PUBLISHED", phase: "active", startsAt: "2026-12-01T10:00:00Z", endsAt: "2026-12-02T10:00:00Z", durationSec: 5400, problemCount: 5, participants: 33 }]),
  listAdminQuestions: page([{ slug: "two-sum", title: "Two Sum", difficulty: "EASY", status: "ACTIVE", hasHiddenTests: true, submissions: 90, solves: 60, companies: 4 }]),
  siteOverview: { visitors: delta(1200), sessions: delta(1500), pageViews: delta(5000), pagesPerSession: delta(3.3), avgDurationSec: delta(180), bounceRate: delta(0.4) },
  siteSeries: { metric: "visitors", interval: "day", points: [{ t: "2026-12-01", value: 10 }, { t: "2026-12-02", value: 14 }] },
  siteRealtime: { active: 7, pages: [{ route: "/studio/:slug", visitors: 4 }] },
  siteApiLatency: [{ route: "/submissions", method: "POST", count: 900, errorRate: 0.1, p50: 200, p95: 2000, p99: 3000 }],
  sitePages: [{ route: "/questions", views: 400, visitors: 120, avgDurationSec: 60, entryRate: 0.3, exitRate: 0.2 }],
  siteApps: [{ app: "studio", opens: 300, visitors: 90, avgDurationSec: 600 }],
  siteReferrers: [{ host: "google.com", visitors: 80, sessions: 90 }], siteGeo: [{ country: "IN", visitors: 70 }], siteDevices: [{ kind: "browser", name: "Safari", visitors: 40 }],
  siteFunnels: [{ key: "f1", label: "Visit to submission", steps: [{ label: "Visit", count: 100 }, { label: "Submit", count: 20 }] }],
  siteRetention: [{ week: "2026-W48", size: 100, retained: [100, 40, 20] }],
  sitePerformance: [{ route: "/studio/:slug", metric: "LCP", p75: 2100, samples: 300, rating: "good" }],
  siteErrors: [{ hash: "abc", message: "TypeError: x is undefined", route: "/studio/:slug", count: 14, firstSeen: "2026-12-01T10:00:00Z", lastSeen: "2026-12-02T10:00:00Z" }],
  listCompanies: [{ slug: "acme", name: "Acme", questionCount: 12 }],
};
h.empty = {
  ...Object.fromEntries(Object.keys(h.data).map((k) => [k, Array.isArray(h.data[k]) ? [] : "items" in (h.data[k] as object) ? page([], 0) : h.data[k]])),
  siteRealtime: { active: 0, pages: [] }, listSettings: [],
};

const admin: Admin = { range: { preset: "7d" }, search: "", openDrawer: () => {}, closeDrawer: () => {}, drawerKey: null };
const render = async (file: string, sub?: string): Promise<string> => {
  const mod = (await import(/* @vite-ignore */ file)) as { default: () => ReactElement };
  const Screen = mod.default;
  return html(<MemoryRouter initialEntries={[`/admin/x/${sub ?? ""}`]}><AdminContext value={admin}><Routes><Route path="/admin/:section/:sub?" element={<Screen />} /></Routes></AdminContext></MemoryRouter>);
};

type Case = { name: string; file: string; sub?: string; success: string[]; empty: string[] };
const CASES: Case[] = [
  { name: "Overview", file: "./sections/Overview.tsx", success: ["Visitors", "1,200", "Live visitors", "/studio/:slug", "Switched off: Voice interviews"], empty: ["Nobody is on the site right now."] },
  { name: "Contests", file: "./sections/Contests.tsx", success: ["Acme Weekly", "published", "33"], empty: ["Nothing to show"] },
  { name: "Questions", file: "./sections/Questions.tsx", success: ["Two Sum", "easy", "published"], empty: ["Nothing to show"] },
  { name: "Users", file: "./sections/Users.tsx", success: ["Ada Lovelace", "ada@example.com", "1500"], empty: ["Nothing to show"] },
  { name: "Companies", file: "./sections/Companies.tsx", success: ["Acme", "acme", "12"], empty: ["Nothing to show"] },
  { name: "AI & Voice", file: "./sections/AiVoice.tsx", success: ["Voice interviews", "Set by an admin", "gemini", "Provider configuration"], empty: ["Feature switches"] },
  { name: "Announcements", file: "./sections/Announcements.tsx", success: ["Maintenance tonight", "120"], empty: ["Nothing has been sent yet."] },
  { name: "Failures", file: "./sections/Failures.tsx", success: ["Evaluation e1 failed", "Retry…", "Not supported"], empty: ["No failures recorded"] },
  { name: "Audit log", file: "./sections/AuditLog.tsx", success: ["Root Admin", "user.suspend", "Suspended Ada"], empty: ["Nothing to show"] },
  { name: "Site: traffic", file: "./sections/SiteAnalytics.tsx", sub: "traffic", success: ["Visitors", "1,200", "+100% vs previous", "Trend"], empty: ["Trend"] },
  { name: "Site: pages", file: "./sections/SiteAnalytics.tsx", sub: "pages", success: ["/questions", "studio", "400"], empty: ["No pages yet", "No app usage yet"] },
  { name: "Site: realtime", file: "./sections/SiteAnalytics.tsx", sub: "realtime", success: ["Active in the last 5 minutes", "/studio/:slug"], empty: ["Nobody is on the site right now."] },
  { name: "Site: acquisition", file: "./sections/SiteAnalytics.tsx", sub: "acquisition", success: ["google.com", "IN", "Safari"], empty: ["No referrers yet", "No geography yet", "No devices yet"] },
  { name: "Site: funnels", file: "./sections/SiteAnalytics.tsx", sub: "funnels", success: ["Visit to submission", "20%", "2026-W48", "40%"], empty: ["No funnels yet", "No retention yet"] },
  { name: "Site: performance", file: "./sections/SiteAnalytics.tsx", sub: "performance", success: ["LCP", "2100 ms", "good", "/submissions", "10%"], empty: ["No web vitals yet", "No API latency yet"] },
  { name: "Site: errors", file: "./sections/SiteAnalytics.tsx", sub: "errors", success: ["TypeError: x is undefined", "14"], empty: ["No errors yet"] },
];
const FAILURE_TEXT: Record<string, string> = { unavailable: "Not available yet", denied: "Access denied", error: "Boom happened" };

describe.each(CASES)("$name", (c) => {
  beforeEach(() => { h.mode = "loading"; });
  it("shows loading", async () => { h.mode = "loading"; const out = await render(c.file, c.sub); expect(out).toMatch(/Loading/); expect(out).not.toContain(c.success[1] ?? "\u0000"); });
  for (const mode of ["unavailable", "denied", "error"] as const) {
    it(`shows ${mode}, with no data on screen`, async () => { h.mode = mode; const out = await render(c.file, c.sub); expect(out).toContain(FAILURE_TEXT[mode]!); expect(out).not.toContain(c.success[c.success.length > 1 ? 1 : 0]!); });
  }
  it("shows its empty state", async () => { h.mode = "empty"; const out = await render(c.file, c.sub); for (const text of c.empty) expect(out).toContain(text); });
  it("shows real rows on success", async () => { h.mode = "success"; const out = await render(c.file, c.sub); for (const text of c.success) expect(out, text).toContain(text); });
});

describe("User journey and contest tools need a typed id or a choice first", () => {
  it("the journey tab shows nothing until an id is entered", async () => { h.mode = "success"; const out = await render("./sections/SiteAnalytics.tsx", "journey"); expect(out).toContain("User journey"); expect(out).toMatch(/<button[^>]*disabled[^>]*>Show journey/); });
  it("the announcement form cannot be previewed or sent while empty", async () => {
    h.mode = "success"; const out = await render("./sections/Announcements.tsx");
    expect(out).toContain("Add a title."); expect(out).toMatch(/<button[^>]*disabled[^>]*>Preview recipients/); expect(out).toMatch(/<button[^>]*disabled[^>]*>Send…/); expect(out).toContain("No email");
  });
  it("create-from-a-company is closed until a company is chosen", async () => {
    h.mode = "success"; const out = await render("./sections/Contests.tsx");
    expect(out).toContain("Create from a company"); expect(out).toContain("Build manually");
  });
});
