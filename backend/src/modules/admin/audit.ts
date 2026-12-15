/*
 * The audit trail. Every administrator write calls `audited`, which runs the change and writes its one audit row in the same database
 * transaction: both happen or neither does, so a change can never go unrecorded and a failed change leaves no record of success.
 */
import type { Request } from "express";
import type { Prisma, PrismaClient } from "../../generated/prisma/client.js";

export type Actor = { id: string | null; label: string };
export type AuditEntry = { action: string; targetType: string; targetId?: string | null; summary: string; before?: unknown; after?: unknown; reason?: string | null };
export type Tx = Prisma.TransactionClient;

export const actorOf = (req: Request): Actor => ({ id: req.user!.id, label: req.user!.email || req.user!.id });
export const CLI_ACTOR: Actor = { id: null, label: "cli" };

/** Names that are never written to the trail, however deep they sit. */
const SECRET = /pass(word)?|token|secret|hash|resume|sourceCode|source_code|^code$|apikey|authorization|cookie/i;
const LIMIT = 16_000;

export function scrub(value: unknown, depth = 0): unknown {
  if (value === null || value === undefined) return value ?? null;
  if (depth > 6) return "[nested]";
  if (value instanceof Date) return value.toISOString();
  if (Array.isArray(value)) return value.slice(0, 200).map((item) => scrub(item, depth + 1));
  if (typeof value === "object") {
    return Object.fromEntries(Object.entries(value as Record<string, unknown>).map(([key, item]) => [key, SECRET.test(key) ? "[removed]" : scrub(item, depth + 1)]));
  }
  if (typeof value === "bigint") return value.toString();
  if (typeof value === "string") return value.length > 2000 ? `${value.slice(0, 2000)}…` : value;
  return value;
}

const json = (value: unknown): Prisma.InputJsonValue | undefined => {
  if (value === undefined) return undefined;
  const clean = scrub(value);
  const text = JSON.stringify(clean);
  return (text.length > LIMIT ? { truncated: true, preview: text.slice(0, 2000) } : clean) as Prisma.InputJsonValue;
};

export async function audit(tx: Tx, actor: Actor, entry: AuditEntry) {
  await tx.adminAuditLog.create({
    data: {
      actorId: actor.id, actorLabel: actor.label, action: entry.action, targetType: entry.targetType, targetId: entry.targetId ?? null,
      summary: entry.summary.slice(0, 500), before: json(entry.before), after: json(entry.after), reason: entry.reason?.slice(0, 1000) ?? null
    }
  });
}

/** Runs `work` and writes its audit row in one transaction. `entry` may be built from the result. */
export function audited<T>(prisma: PrismaClient, actor: Actor, entry: AuditEntry | ((result: NoInfer<T>) => AuditEntry), work: (tx: Tx) => Promise<T>, options: { timeout?: number } = {}): Promise<T> {
  return prisma.$transaction(async (tx) => {
    const result = await work(tx);
    await audit(tx, actor, typeof entry === "function" ? entry(result) : entry);
    return result;
  }, { timeout: options.timeout ?? 15_000, maxWait: 10_000 });
}
