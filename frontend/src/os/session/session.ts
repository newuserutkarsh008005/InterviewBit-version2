import { ApiError, csrfToken, refreshSession, request } from "../../api.ts";

export type User = { id: string; name?: string | null; email?: string | null; role?: string; rating?: number };

export type Session =
  | { status: "signedIn"; user: User }
  | { status: "signedOut" }
  | { status: "blocked" }
  | { status: "unavailable" };

const me = () => request<User>("/auth/me", { signal: AbortSignal.timeout(8000) });

/** Stops waiting without cancelling, so a slow refresh can still deliver its cookies. */
function within<T>(ms: number, work: Promise<T>): Promise<T> {
  return new Promise((done, fail) => {
    const timer = setTimeout(() => fail(new Error("timeout")), ms);
    work.then(done, fail).finally(() => clearTimeout(timer));
  });
}

const unauthenticated = (error: unknown) => error instanceof ApiError && error.status === 401;

async function resolve(): Promise<Session> {
  try {
    return { status: "signedIn", user: await me() };
  } catch (error) {
    if (error instanceof ApiError && error.code === "ACCOUNT_UNAVAILABLE") return { status: "blocked" };
    if (!unauthenticated(error)) return { status: "unavailable" };
  }
  try {
    return (await within(12_000, refreshSession())) ? { status: "signedIn", user: await me() } : { status: "signedOut" };
  } catch (error) {
    return unauthenticated(error) ? { status: "signedOut" } : { status: "unavailable" };
  }
}

let pending: Promise<Session> | null = null;

/** Concurrent callers share one resolution. */
export function resolveSession(): Promise<Session> {
  pending ??= resolve().finally(() => { pending = null; });
  return pending;
}

export async function signOut(): Promise<void> {
  await request("/auth/logout", { method: "POST", headers: { "x-csrf-token": await csrfToken() } });
}

/**
 * Google sign-in is a full-page visit to the backend. VITE_AUTH_ORIGIN is the backend's origin; leave it
 * unset when the frontend and /api share an origin (as with the dev proxy). See frontend/.env.example.
 */
export function signInUrl(origin: string | undefined = import.meta.env.VITE_AUTH_ORIGIN): string {
  return `${(origin ?? "").trim().replace(/\/+$/, "")}/api/v1/auth/google`;
}
