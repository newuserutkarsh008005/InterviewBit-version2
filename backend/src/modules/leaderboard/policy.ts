import { createHash } from "node:crypto";

/** What a user may be called on the leaderboard, and what everyone else is called until they choose. The sign-in name is never used. */
export const NAME_RULES = {
  minLength: 3,
  maxLength: 24,
  allowed: "Letters, digits, spaces, dots, underscores and hyphens; it must start and end with a letter or digit",
  reserved: "Names that look like staff or like the anonymous codes (Candidate-...) are not available"
} as const;

const SHAPE = /^[A-Za-z0-9][A-Za-z0-9 ._-]{1,22}[A-Za-z0-9]$/;
const RESERVED = ["admin", "administrator", "moderator", "support", "staff", "system", "official", "interviewbit", "root", "owner", "team"];

/** Lowercase, with separators removed, so "Ada_L", "ada l" and "AdaL" are the same name. Used for uniqueness. */
export const nameKey = (name: string) => name.toLowerCase().replace(/[ ._-]+/g, "");

export type NameCheck = { ok: true; name: string; key: string } | { ok: false; reason: string };

export function checkName(raw: string): NameCheck {
  const name = raw.trim().replace(/\s+/g, " ");
  if (name.length < NAME_RULES.minLength || name.length > NAME_RULES.maxLength) return { ok: false, reason: `Use ${NAME_RULES.minLength} to ${NAME_RULES.maxLength} characters` };
  if (!SHAPE.test(name)) return { ok: false, reason: NAME_RULES.allowed };
  const key = nameKey(name);
  if (key.startsWith("candidate")) return { ok: false, reason: NAME_RULES.reserved };
  if (RESERVED.some((word) => key === word || key.startsWith(word))) return { ok: false, reason: NAME_RULES.reserved };
  // Looks like an address, a link or a handle: a way to publish contact details.
  if (/www|http|\.com|\.net|\.org|\.io|\.in\b/.test(name.toLowerCase())) return { ok: false, reason: "A name cannot look like a web address" };
  return { ok: true, name, key };
}

/** The name shown for someone who has not chosen one: stable, unique enough to tell people apart, and reveals nothing about them. */
export const anonymousName = (userId: string) => `Candidate-${createHash("sha256").update(`leaderboard:${userId}`).digest("hex").slice(0, 6)}`;
