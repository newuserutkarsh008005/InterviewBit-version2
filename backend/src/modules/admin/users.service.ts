/*
 * Role and status changes, shared by the admin API and the `admin:grant` command so both follow the same rules:
 * an account cannot change its own role or status, and the last active administrator can never lose the role or be suspended.
 * Changes to who is an administrator are serialised with an advisory lock so two at once cannot both pass the "someone else is admin" check.
 */
import type { PrismaClient } from "../../generated/prisma/client.js";
import { audit, type Actor, type Tx } from "./audit.js";
import { AdminError } from "./errors.js";

export const ROLES = ["CANDIDATE", "ADMIN", "INSTITUTION", "EMPLOYER"] as const;
export type Role = (typeof ROLES)[number];
export const USER_STATUS = { active: "ACTIVE", suspended: "SUSPENDED" } as const;

const lockAdmins = (tx: Tx) => tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext('admin-role-changes'))`;
const otherActiveAdmins = (tx: Tx, userId: string) => tx.user.count({ where: { role: "ADMIN", status: USER_STATUS.active, id: { not: userId } } });

export async function findUser(db: Pick<PrismaClient, "user">, target: string) {
  const isId = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(target);
  if (isId) return db.user.findUnique({ where: { id: target } });
  const matches = await db.user.findMany({ where: { email: { equals: target, mode: "insensitive" } }, take: 2 });
  if (matches.length > 1) throw new AdminError(409, "AMBIGUOUS_USER", "More than one account has that email; use the user id");
  return matches[0] ?? null;
}

export async function setRole(prisma: PrismaClient, input: { userId: string; role: Role; actor: Actor; reason?: string | null; selfCheck?: boolean }) {
  return prisma.$transaction(async (tx) => {
    await lockAdmins(tx);
    const user = await tx.user.findUnique({ where: { id: input.userId } });
    if (!user) throw new AdminError(404, "USER_NOT_FOUND", "User not found");
    if (input.selfCheck !== false && input.actor.id === user.id) throw new AdminError(403, "CANNOT_CHANGE_OWN_ROLE", "You cannot change your own role");
    if (user.role === input.role) throw new AdminError(409, "ROLE_UNCHANGED", `The user already has the role ${input.role}`);
    if (user.role === "ADMIN" && user.status === USER_STATUS.active && (await otherActiveAdmins(tx, user.id)) === 0) {
      throw new AdminError(409, "LAST_ADMIN", "This is the last active administrator and cannot lose the role");
    }
    const updated = await tx.user.update({ where: { id: user.id }, data: { role: input.role } });
    await audit(tx, input.actor, { action: "user.role.change", targetType: "user", targetId: user.id, summary: `Role ${user.role} to ${input.role} for ${user.email ?? user.id}`, before: { role: user.role }, after: { role: updated.role }, reason: input.reason });
    return updated;
  });
}

export async function setStatus(prisma: PrismaClient, input: { userId: string; status: "ACTIVE" | "SUSPENDED"; actor: Actor; reason: string }) {
  return prisma.$transaction(async (tx) => {
    await lockAdmins(tx);
    const user = await tx.user.findUnique({ where: { id: input.userId } });
    if (!user) throw new AdminError(404, "USER_NOT_FOUND", "User not found");
    if (input.actor.id === user.id) throw new AdminError(403, "CANNOT_CHANGE_OWN_STATUS", "You cannot suspend or restore your own account");
    if (user.status === input.status) throw new AdminError(409, "STATUS_UNCHANGED", `The account is already ${input.status.toLowerCase()}`);
    if (input.status === USER_STATUS.suspended && user.role === "ADMIN" && user.status === USER_STATUS.active && (await otherActiveAdmins(tx, user.id)) === 0) {
      throw new AdminError(409, "LAST_ADMIN", "This is the last active administrator and cannot be suspended");
    }
    const updated = await tx.user.update({ where: { id: user.id }, data: { status: input.status } });
    let revoked = 0;
    if (input.status === USER_STATUS.suspended) {
      // Access ends at once: the refresh sessions are closed, and the auth check already refuses any account that is not ACTIVE.
      revoked = (await tx.refreshSession.updateMany({ where: { userId: user.id, revokedAt: null }, data: { revokedAt: new Date() } })).count;
    }
    await audit(tx, input.actor, {
      action: input.status === USER_STATUS.suspended ? "user.suspend" : "user.restore", targetType: "user", targetId: user.id,
      summary: `${input.status === USER_STATUS.suspended ? "Suspended" : "Restored"} ${user.email ?? user.id}`, before: { status: user.status }, after: { status: updated.status, sessionsRevoked: revoked }, reason: input.reason
    });
    return { user: updated, sessionsRevoked: revoked };
  });
}
