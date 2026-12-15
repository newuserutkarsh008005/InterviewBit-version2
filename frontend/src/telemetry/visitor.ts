/** An anonymous visitor id: random, kept in this browser, replaced every 13 months, and never derived from anything about the person. */
export type Visitor = { id: string; createdAt: number };
export type Session = { id: string; lastSeen: number };
export const VISITOR_KEY = "ibos.visitor.v1";
export const SESSION_KEY = "ibos.session.v1";
export const VISITOR_TTL_MS = 13 * 30.44 * 86_400_000;
export const SESSION_IDLE_MS = 30 * 60_000;

export const randomId = (rand: () => number) => Array.from({ length: 4 }, () => Math.floor(rand() * 0xffffffff).toString(16).padStart(8, "0")).join("");

export function loadVisitor(raw: string | null, now: number, rand: () => number): Visitor {
  try {
    const v = JSON.parse(raw ?? "null") as Partial<Visitor> | null;
    if (v && typeof v.id === "string" && /^[0-9a-f]{32}$/.test(v.id) && typeof v.createdAt === "number" && now - v.createdAt < VISITOR_TTL_MS && v.createdAt <= now) return v as Visitor;
  } catch { /* fall through to a new id */ }
  return { id: randomId(rand), createdAt: now };
}
/** The same session while the person keeps being active; a new one after 30 minutes of nothing. */
export function touchSession(raw: string | null, now: number, rand: () => number): Session {
  try {
    const s = JSON.parse(raw ?? "null") as Partial<Session> | null;
    if (s && typeof s.id === "string" && /^[0-9a-f]{32}$/.test(s.id) && typeof s.lastSeen === "number" && now - s.lastSeen < SESSION_IDLE_MS && s.lastSeen <= now) return { id: s.id, lastSeen: now };
  } catch { /* new session */ }
  return { id: randomId(rand), lastSeen: now };
}
