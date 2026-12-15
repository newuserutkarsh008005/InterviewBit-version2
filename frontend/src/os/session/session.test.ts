import { afterEach, describe, expect, it, vi } from "vitest";
import { api, resetRefreshMemory, SESSION_ENDED } from "../../api.ts";
import { bootKind } from "../boot/bootKind.ts";
import { DEFAULTS, parsePreferences } from "./preferences.ts";
import { resolveSession, signInUrl } from "./session.ts";

const ok = (data: unknown) => new Response(JSON.stringify({ data }), { status: 200 });
const fail = (status: number, code: string) => new Response(JSON.stringify({ error: { code, message: code } }), { status });

/** Each path answers from its own queue; the last entry repeats. */
function server(routes: Record<string, Array<() => Response>>) {
  const calls: string[] = [];
  vi.stubGlobal("fetch", vi.fn(async (url: string) => {
    const path = url.replace("/api/v1", "");
    calls.push(path);
    const queue = routes[path]!;
    return (queue.length > 1 ? queue.shift()! : queue[0]!)();
  }));
  return calls;
}
const csrf = [() => ok({ csrfToken: "t" })];
const expired = () => fail(401, "UNAUTHENTICATED");

afterEach(() => { vi.unstubAllGlobals(); resetRefreshMemory(); });

describe("resolveSession", () => {
  it("renews an expired access token, once even when called concurrently", async () => {
    const calls = server({ "/auth/me": [expired, () => ok({ id: "u1" })], "/auth/csrf": csrf, "/auth/refresh": [() => ok({})] });
    const [a, b] = await Promise.all([resolveSession(), resolveSession()]);
    expect(a).toEqual({ status: "signedIn", user: { id: "u1" } });
    expect(b).toEqual(a);
    expect(calls.filter((c) => c === "/auth/refresh")).toHaveLength(1);
  });

  it("is signed out when there is nothing to renew", async () => {
    server({ "/auth/me": [expired], "/auth/csrf": csrf, "/auth/refresh": [() => fail(401, "REFRESH_TOKEN_MISSING")] });
    expect(await resolveSession()).toEqual({ status: "signedOut" });
  });

  it("is signed out, not unreachable, if the renewed session is still rejected", async () => {
    server({ "/auth/me": [expired], "/auth/csrf": csrf, "/auth/refresh": [() => ok({})] });
    expect(await resolveSession()).toEqual({ status: "signedOut" });
  });

  it("does not call an outage a sign-out", async () => {
    server({ "/auth/me": [() => new Response("", { status: 502 })] });
    expect(await resolveSession()).toEqual({ status: "unavailable" });
  });

  it("reports a blocked account", async () => {
    server({ "/auth/me": [() => fail(403, "ACCOUNT_UNAVAILABLE")] });
    expect(await resolveSession()).toEqual({ status: "blocked" });
  });
});

describe("api", () => {
  it("renews and retries after a 401", async () => {
    server({ "/interviews": [expired, () => ok([1])], "/auth/csrf": csrf, "/auth/refresh": [() => ok({})] });
    expect(await api("/interviews")).toEqual([1]);
  });

  it("announces the end of a session it cannot renew", async () => {
    const ended = vi.fn();
    vi.stubGlobal("dispatchEvent", (event: Event) => ended(event.type));
    server({ "/interviews": [expired], "/auth/csrf": csrf, "/auth/refresh": [() => fail(401, "INVALID_REFRESH_TOKEN")] });
    await expect(api("/interviews")).rejects.toThrow();
    expect(ended).toHaveBeenCalledWith(SESSION_ENDED);
  });

  it.each([429, 500])("keeps the session when refresh fails with %i, and does not hammer it", async (status) => {
    const ended = vi.fn();
    vi.stubGlobal("dispatchEvent", ended);
    const calls = server({ "/interviews": [expired], "/auth/csrf": csrf, "/auth/refresh": [() => fail(status, "NOPE")] });
    await expect(api("/interviews")).rejects.toThrow();
    await expect(api("/interviews")).rejects.toThrow();
    expect(ended).not.toHaveBeenCalled();
    expect(calls.filter((c) => c === "/auth/refresh")).toHaveLength(1);
  });

  it("retries a refresh once when only the CSRF token was stale", async () => {
    const calls = server({ "/interviews": [expired, () => ok([1])], "/auth/csrf": csrf, "/auth/refresh": [() => fail(403, "CSRF_TOKEN_INVALID"), () => ok({})] });
    expect(await api("/interviews")).toEqual([1]);
    expect(calls.filter((c) => c === "/auth/refresh")).toHaveLength(2);
  });

  it("does not rotate again for a 401 from a request sent before the last refresh", async () => {
    let release!: (response: Response) => void;
    const slow = new Promise<Response>((done) => { release = done; });
    let slowCalls = 0;
    const calls: string[] = [];
    vi.stubGlobal("fetch", vi.fn(async (url: string) => {
      const path = url.replace("/api/v1", "");
      calls.push(path);
      if (path === "/slow") return slowCalls++ ? ok("late") : slow;
      if (path === "/fast") return calls.filter((c) => c === "/fast").length > 1 ? ok("fast") : expired();
      return path === "/auth/csrf" ? ok({ csrfToken: "t" }) : ok({});
    }));
    const late = api("/slow");
    await new Promise((done) => setTimeout(done, 5));
    expect(await api("/fast")).toBe("fast");
    release(expired());
    expect(await late).toBe("late");
    expect(calls.filter((c) => c === "/auth/refresh")).toHaveLength(1);
  });

  it("does not keep trying to refresh once there is no session", async () => {
    const calls = server({ "/interviews": [expired], "/auth/csrf": csrf, "/auth/refresh": [() => fail(401, "REFRESH_TOKEN_MISSING")] });
    await expect(api("/interviews")).rejects.toThrow();
    await expect(api("/interviews")).rejects.toThrow();
    expect(calls.filter((c) => c === "/auth/refresh")).toHaveLength(1);
  });
});

describe("signInUrl", () => {
  it("is same-origin when unset and uses the configured origin otherwise", () => {
    expect(signInUrl("")).toBe("/api/v1/auth/google");
    expect(signInUrl("https://api.example.com/")).toBe("https://api.example.com/api/v1/auth/google");
  });
});

describe("preferences and boot", () => {
  it("ignores corrupt or unknown stored values", () => {
    expect(parsePreferences("{oops")).toEqual(DEFAULTS);
    expect(parsePreferences(JSON.stringify({ glass: "neon", clock24: "yes", token: "x" }))).toEqual(DEFAULTS);
  });

  it("boots fully once, briefly when returning, not at all on refresh or reduced motion", () => {
    const base = { visited: false, bootedThisTab: false, reducedMotion: false };
    expect(bootKind(base)).toBe("first");
    expect(bootKind({ ...base, visited: true })).toBe("returning");
    expect(bootKind({ ...base, visited: true, bootedThisTab: true })).toBe("none");
    expect(bootKind({ ...base, reducedMotion: true })).toBe("none");
  });
});

import { BOOT_STEPS, bootProgress, rainHead } from "../boot/bootKind.ts";

describe("boot sequence", () => {
  it("reveals the log in order and ends full", () => {
    expect(bootProgress(0, 1000).lines).toBe(0);
    expect(bootProgress(500, 1000, 6).lines).toBe(3);
    expect(bootProgress(5000, 1000)).toEqual({ fraction: 1, lines: BOOT_STEPS.length });
    expect(bootProgress(0, 0).fraction).toBe(1);
  });

  it("moves each column's head steadily and wraps", () => {
    expect(rainHead(40, 0, 10, 1000)).toBeGreaterThan(rainHead(40, 0, 10, 0));
    expect(rainHead(40, 0, 10, 100000)).toBeLessThan(40 + 12);
  });
});
