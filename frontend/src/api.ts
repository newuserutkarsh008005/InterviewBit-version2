export class ApiError extends Error {
  status: number;
  code?: string;
  constructor(message: string, status: number, code?: string) {
    super(message);
    this.status = status;
    this.code = code;
  }
}

/** Fired when a request found the session expired and it could not be renewed. */
export const SESSION_ENDED = "ibos:session-ended";

/** What a request looked like from outside, for measuring. It carries no body, headers or response data. */
export type ApiCall = { path: string; method: string; status: number; durationMs: number };
let observer: ((call: ApiCall) => void) | null = null;
/** Sets who is told about each request (one observer). Returns a function that removes it. An observer can never change or break a request. */
export function observeApi(fn: (call: ApiCall) => void): () => void {
  observer = fn;
  return () => { if (observer === fn) observer = null; };
}
const tell = (path: string, method: string, status: number, startedAt: number) => {
  try { observer?.({ path, method, status, durationMs: (globalThis.performance?.now?.() ?? Date.now()) - startedAt }); } catch { /* measuring never breaks a request */ }
};

/** One request, no session renewal. Use `api` unless you are handling the session itself. */
export async function request<T>(path: string, options: RequestInit = {}): Promise<T> {
  const { headers, ...rest } = options;
  const startedAt = globalThis.performance?.now?.() ?? Date.now();
  let response: Response;
  try {
    response = await fetch(`/api/v1${path}`, {
      ...rest,
      credentials: "include",
      headers: { "Content-Type": "application/json", ...(headers || {}) }
    });
  } catch (error) {
    tell(path, rest.method ?? "GET", 0, startedAt);
    throw error;
  }
  tell(path, rest.method ?? "GET", response.status, startedAt);
  const body = await response.json().catch(() => null);
  if (!response.ok) throw new ApiError(body?.error?.message || `Request failed (${response.status})`, response.status, body?.error?.code);
  return body.data as T;
}

export const csrfToken = async () => (await request<{ csrfToken: string }>("/auth/csrf")).csrfToken;

/* The backend rotates refresh tokens and treats a reused one as theft, so only one refresh may run at a
   time: one promise per tab, a Web Lock across tabs, and a timestamp so nobody repeats a fresh rotation. */
const REFRESHED_AT = "ibos.refreshedAt";
let refreshing: Promise<boolean> | null = null;
let refreshedAt = 0;
// After a refresh that found no session or failed, ordinary requests stop retrying it for a while.
let holdOffUntil = 0;

export function resetRefreshMemory() {
  refreshedAt = 0;
  holdOffUntil = 0;
}

function lastRefresh(): number {
  try { return Math.max(refreshedAt, Number(localStorage.getItem(REFRESHED_AT)) || 0); } catch { return refreshedAt; }
}

/* Deliberately no abort signal: cancelling could drop the new cookies after the server has rotated the old
   token, and presenting that old token again would revoke the session. */
const postRefresh = async () => request("/auth/refresh", { method: "POST", headers: { "x-csrf-token": await csrfToken() } });

async function rotate(since: number): Promise<boolean> {
  if (lastRefresh() > since) return true;
  try {
    // A CSRF rejection happens before any rotation (another request replaced the cookie), so one retry is safe.
    await postRefresh().catch((error) => {
      if (error instanceof ApiError && error.code === "CSRF_TOKEN_INVALID") return postRefresh();
      throw error;
    });
  } catch (error) {
    if (error instanceof ApiError && error.status === 401) return false;
    throw error;
  }
  refreshedAt = Date.now();
  try { localStorage.setItem(REFRESHED_AT, String(refreshedAt)); } catch { /* storage blocked */ }
  return true;
}

/**
 * Resolves false when there is no session left to renew; rejects if that could not be determined.
 * `since` is when the failed request was sent: a refresh completed after that already covers it.
 */
export function refreshSession(since = Date.now()): Promise<boolean> {
  refreshing ??= Promise.resolve(
    navigator.locks ? navigator.locks.request("ibos-refresh", () => rotate(since)) : rotate(since)
  ).then(
    (renewed) => { holdOffUntil = renewed ? 0 : Date.now() + 60_000; return renewed; },
    (error) => { holdOffUntil = Date.now() + 10_000; throw error; }
  ).finally(() => { refreshing = null; });
  return refreshing;
}

export async function api<T>(path: string, options: RequestInit = {}): Promise<T> {
  const sentAt = Date.now();
  try {
    return await request<T>(path, options);
  } catch (error) {
    if (!(error instanceof ApiError) || error.status !== 401 || Date.now() < holdOffUntil) throw error;
    // Only a definite "no session" ends the session. An outage or rate limit leaves it as it was.
    const renewed = await refreshSession(sentAt).catch(() => null);
    if (renewed === false) globalThis.dispatchEvent?.(new Event(SESSION_ENDED));
    if (!renewed) throw error;
    // The 401 came from the auth guard, so nothing ran and a retry is safe. Refreshing replaced the CSRF cookie.
    const headers = { ...(options.headers as Record<string, string> | undefined) };
    if (headers["x-csrf-token"]) headers["x-csrf-token"] = await csrfToken();
    return request<T>(path, { ...options, headers });
  }
}
