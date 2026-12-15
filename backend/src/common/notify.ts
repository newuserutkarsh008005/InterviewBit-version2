import { randomUUID } from "node:crypto";
import type { PrismaClient } from "../generated/prisma/client.js";

/** Records a notification. Never throws: a notification must not undo or block the action that caused it. */
export async function notify(prisma: PrismaClient, userId: string, note: { type: string; title: string; body: string; data?: object }) {
  try {
    await prisma.notification.create({ data: { id: randomUUID(), userId, ...note } });
  } catch {
    // The table may not exist yet, or the database may be briefly unavailable.
  }
}
