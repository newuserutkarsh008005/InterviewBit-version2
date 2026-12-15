import type { PrismaClient } from "../../generated/prisma/client.js";

/** One row per import, so the console can show what was loaded, when, and by whom. The importers call this after they finish. */
export async function recordImport(prisma: Pick<PrismaClient, "importRun">, run: { kind: "companies" | "questions"; folderName: string; startedAt: Date; companies?: number; links?: number; ignoredRows?: number; summary?: object; startedBy?: string }) {
  try {
    await prisma.importRun.create({ data: { kind: run.kind, startedBy: run.startedBy ?? "cli", folderName: run.folderName, companies: run.companies ?? 0, links: run.links ?? 0, ignoredRows: run.ignoredRows ?? 0, startedAt: run.startedAt, finishedAt: new Date(), summary: run.summary } });
  } catch {
    // The import itself succeeded; failing to note it must not make it look as though it failed.
  }
}
