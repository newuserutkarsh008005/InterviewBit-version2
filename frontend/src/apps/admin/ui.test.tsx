import { renderToStaticMarkup as html } from "react-dom/server";
import { MemoryRouter } from "react-router-dom";
import { describe, expect, it, vi } from "vitest";
import { ShellContext, type Shell } from "../context.ts";
import { classify, rangeParam, validRange } from "../../services/admin.ts";
import { ApiError } from "../../api.ts";
import AdminConsole from "./AdminConsole.tsx";
import { ConfirmDialog } from "./ui/ConfirmDialog.tsx";
import { DataTable } from "./ui/DataTable.tsx";
import { DateRange } from "./ui/DateRange.tsx";
import { DiffView } from "./ui/DiffView.tsx";
import { FailureView, Load } from "./ui/States.tsx";
import { StatCard } from "./ui/StatCard.tsx";
import type { Loaded } from "./ui/useLoad.ts";

const loaded = <T,>(p: Partial<Loaded<T>>): Loaded<T> => ({ data: undefined, failure: undefined, loading: false, reload: () => {}, ...p });

describe("how a failure is classified", () => {
  const e = (status: number, code?: string, message = "msg") => classify(new ApiError(message, status, code));
  it("treats an unknown route as not available yet, but a missing record as an error", () => {
    expect(e(404, "NOT_FOUND").kind).toBe("unavailable"); expect(e(405).kind).toBe("unavailable"); expect(e(501).kind).toBe("unavailable");
    expect(e(404, "USER_NOT_FOUND").kind).toBe("error");
  });
  it("maps the other statuses", () => {
    expect(e(401).kind).toBe("signedOut"); expect(e(403, "FORBIDDEN", "Admins only").kind).toBe("denied"); expect(e(409, "LAST_ADMIN").kind).toBe("conflict");
    expect(e(422).kind).toBe("invalid"); expect(e(500).kind).toBe("error"); expect(classify(new Error("boom")).message).toBe("boom");
  });
  it("sends a range the way the server expects it", () => {
    expect(rangeParam({ preset: "7d" })).toBe("7d"); expect(rangeParam({ from: "2026-12-01", to: "2026-12-05" })).toBe("2026-12-01..2026-12-05");
    expect(validRange({ from: "2026-12-05", to: "2026-12-01" })).toBe(false); expect(validRange({ from: "2026-12-01", to: "2026-12-01" })).toBe(true); expect(validRange({ from: "", to: "" })).toBe(false);
  });
});

describe("loading, empty, error and access-denied states", () => {
  const render = (state: Loaded<string[]>) => html(<Load state={state} label="things" empty={(d) => d.length === 0}>{(d) => <p>got {d.join(",")}</p>}</Load>);
  it("shows loading", () => expect(render(loaded({ loading: true }))).toContain("Loading things"));
  it("shows the data", () => expect(render(loaded({ data: ["a", "b"] }))).toContain("got a,b"));
  it("shows empty", () => { const out = render(loaded({ data: [] })); expect(out).toContain("No things yet"); expect(out).not.toContain("got"); });
  it("shows an error with a retry", () => { const out = render(loaded({ failure: { kind: "error", message: "It broke" } })); expect(out).toContain("Could not load things"); expect(out).toContain("It broke"); expect(out).toContain("Try again"); });
  it("shows not available yet, never fake data", () => { const out = render(loaded({ failure: { kind: "unavailable", message: "x" } })); expect(out).toContain("Not available yet"); expect(out).toContain("does not offer things yet"); expect(out).not.toContain("got"); });
  it("shows access denied and signed out", () => {
    expect(render(loaded({ failure: { kind: "denied", message: "Admins only" } }))).toContain("Access denied");
    expect(render(loaded({ failure: { kind: "signedOut", message: "" } }))).toContain("Session ended");
  });
  it("keeps showing data it already has when a reload fails", () => expect(render(loaded({ data: ["a"], failure: { kind: "error", message: "x" } }))).toContain("got a"));
  it("a stat card never shows a zero for something it could not load", () => {
    expect(html(<StatCard label="Visitors" failure={{ kind: "unavailable", message: "" }} />)).toContain("Not available yet");
    expect(html(<StatCard label="Visitors" loading />)).toContain("Loading");
    const ok = html(<StatCard label="Visitors" value={1500} previous={1000} />); expect(ok).toContain("1,500"); expect(ok).toContain("+50% vs previous");
    expect(html(<StatCard label="Visitors" value={3} previous={null} />)).toContain("No earlier period");
  });
  it("FailureView needs no retry button without a handler", () => expect(html(<FailureView failure={{ kind: "error", message: "x" }} label="y" />)).not.toContain("Try again"));
});

describe("server-paginated table", () => {
  const cols = [{ key: "n", label: "Name", render: (r: { n: string }) => r.n, sort: "name" }];
  it("shows one page, the range and the page count", () => {
    const out = html(<DataTable caption="People" columns={cols} rows={[{ n: "Ada" }, { n: "Bo" }]} rowKey={(r) => r.n} page={2} limit={2} total={5} onPage={() => {}} sort={{ key: "name", dir: "asc" }} onSort={() => {}} />);
    expect(out).toContain("3–4 of 5"); expect(out).toContain("Page 2 of 3"); expect(out).toContain("Ada"); expect(out).toContain('aria-sort="ascending"');
  });
  it("disables Previous on the first page and Next on the last", () => {
    const first = html(<DataTable caption="P" columns={cols} rows={[{ n: "A" }]} rowKey={(r) => r.n} page={1} limit={1} total={2} onPage={() => {}} />);
    expect(first).toMatch(/disabled[^>]*>Previous/); expect(first).not.toMatch(/disabled[^>]*>Next/);
    const last = html(<DataTable caption="P" columns={cols} rows={[{ n: "A" }]} rowKey={(r) => r.n} page={2} limit={1} total={2} onPage={() => {}} />);
    expect(last).toMatch(/disabled[^>]*>Next/);
  });
  it("shows loading and empty states, and a button to open a row", () => {
    expect(html(<DataTable caption="P" columns={cols} rows={[]} rowKey={(r: { n: string }) => r.n} page={1} limit={5} total={0} onPage={() => {}} loading />)).toContain("Loading");
    expect(html(<DataTable caption="P" columns={cols} rows={[]} rowKey={(r: { n: string }) => r.n} page={1} limit={5} total={0} onPage={() => {}} />)).toContain("Nothing to show");
    expect(html(<DataTable caption="P" columns={cols} rows={[{ n: "Ada" }]} rowKey={(r) => r.n} page={1} limit={5} total={1} onPage={() => {}} onOpen={() => {}} openLabel={(r) => `Open ${r.n}`} />)).toContain('aria-label="Open Ada"');
  });
});

describe("confirmation with a mandatory reason", () => {
  const dialog = (extra = {}) => html(<ConfirmDialog open title="Suspend" description="Are you sure?" confirmLabel="Suspend" onConfirm={vi.fn()} onClose={() => {}} {...extra} />);
  it("asks for a reason and keeps the confirm button off until there is one", () => {
    const out = dialog(); expect(out).toContain("Reason (recorded in the audit log)"); expect(out).toContain('aria-required="true"'); expect(out).toMatch(/<button[^>]*disabled[^>]*>Suspend<\/button>/);
  });
  it("has no reason box when one is not required, and the button is on", () => {
    const out = dialog({ requireReason: false }); expect(out).not.toContain("Reason"); expect(out).not.toMatch(/<button[^>]*disabled[^>]*>Suspend<\/button>/);
  });
  it("always offers Cancel", () => expect(dialog()).toContain("Cancel"));
});

describe("before and after", () => {
  it("writes the kind of change out in words", () => {
    const out = html(<DiffView before={{ role: "CANDIDATE", a: 1 }} after={{ role: "ADMIN", b: 2 }} />);
    expect(out).toContain("Changed"); expect(out).toContain("Added"); expect(out).toContain("Removed"); expect(out).toContain("role");
  });
  it("says when there is nothing to compare", () => expect(html(<DiffView before={null} after={null} />)).toContain("No field-level changes"));
});

describe("date range", () => {
  it("offers presets and a custom range", () => { const out = html(<DateRange value={{ preset: "30d" }} onChange={() => {}} />); for (const l of ["24 hours", "7 days", "30 days", "90 days", "Custom"]) expect(out).toContain(l); });
  it("shows date fields for a custom range, with Apply off when the dates are out of order", () => {
    const out = html(<DateRange value={{ from: "2026-12-05", to: "2026-12-01" }} onChange={() => {}} />); expect(out).toContain('type="date"'); expect(out).toMatch(/<button[^>]*disabled[^>]*>Apply/);
  });
});

describe("who can open the Admin Console", () => {
  const shell = (session: unknown, user: unknown) => ({ session, user }) as unknown as Shell;
  const page = (s: Shell) => html(<MemoryRouter><ShellContext value={s}><AdminConsole /></ShellContext></MemoryRouter>);
  it("shows a clear unavailable screen to a candidate who types the address", () => {
    const out = page(shell({ status: "signedIn" }, { id: "1", role: "CANDIDATE" }));
    expect(out).toContain("Admin Console is not available"); expect(out).not.toContain("Admin sections"); expect(out).not.toContain("Audit log");
  });
  it("treats every non-admin role the same", () => { for (const role of ["INSTITUTION", "EMPLOYER", undefined, "admin"]) expect(page(shell({ status: "signedIn" }, { id: "1", role }))).toContain("not available"); });
  it("asks a signed-out visitor to sign in, and waits while the session loads", () => {
    expect(page(shell({ status: "signedOut" }, null))).toContain("Sign in to continue");
    expect(page(shell({ status: "loading" }, null))).toContain("Checking your session");
  });
  it("shows the sidebar, the sections and the top bar to an admin", () => {
    const out = page(shell({ status: "signedIn" }, { id: "1", role: "ADMIN" }));
    expect(out).toContain("Admin sections"); for (const l of ["Overview", "Site analytics", "Contests", "Questions", "Users", "Companies", "AI &amp; Voice", "Announcements", "Failures", "Audit log"]) expect(out).toContain(l);
    for (const g of ["Monitor", "Operate", "Platform"]) expect(out).toContain(g);
    expect(out).toContain("Date range"); expect(out).toContain('aria-current="page"');
  });
});
