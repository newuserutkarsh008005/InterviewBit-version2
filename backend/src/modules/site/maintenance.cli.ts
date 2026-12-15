import { loadEnvironment } from "../../config/environment.js";
import { createPrismaClient } from "../../config/database.js";
import { prune, rollupApiHours, rollupDay, runMaintenance, RETENTION, startOfDay, storageReport } from "./maintenance.js";

/**
 * npm run site:rollup   [-- --day YYYY-MM-DD]  roll up one day (default: every past day that has events), then API hours
 * npm run site:prune                           delete what is past its retention limit
 * npm run site:storage                         size of every analytics table
 * All of them are safe to run again.
 */
async function main() {
  const [command, ...rest] = process.argv.slice(2);
  const env = loadEnvironment();
  if (!env.DATABASE_URL) throw new Error("DATABASE_URL is required");
  const prisma = createPrismaClient(env.DATABASE_URL);
  try {
    if (command === "rollup") {
      const at = rest.indexOf("--day");
      if (at >= 0) {
        const day = new Date(`${rest[at + 1]}T00:00:00Z`);
        if (Number.isNaN(day.getTime()) || day >= startOfDay(new Date())) throw new Error("--day must be a past date, YYYY-MM-DD");
        console.log(await rollupDay(prisma, day));
      } else console.log(await runMaintenance(prisma));
      console.log({ apiHoursWritten: Number(await rollupApiHours(prisma, new Date(Date.now() - RETENTION.apiMinuteDays * 86_400_000))) });
    } else if (command === "prune") console.log(await prune(prisma));
    else if (command === "storage") console.log(JSON.stringify(await storageReport(prisma), null, 2));
    else throw new Error("Usage: site:rollup [-- --day YYYY-MM-DD] | site:prune | site:storage");
  } finally { await prisma.$disconnect(); }
}
main().catch((error) => { console.error(error instanceof Error ? error.message : error); process.exitCode = 1; });
