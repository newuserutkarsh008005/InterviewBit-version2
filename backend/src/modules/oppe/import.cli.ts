import fs from "node:fs/promises";
import path from "node:path";
import { loadEnvironment } from "../../config/environment.js";
import { createPrismaClient } from "../../config/database.js";

/** npm run oppe:import. Insert-only: questions already in the table are left as they are. */
async function main() {
  if (process.env.NODE_ENV === "production") throw new Error("OPPE import is disabled when NODE_ENV=production");
  const env = loadEnvironment();
  if (!env.DATABASE_URL) throw new Error("DATABASE_URL is required");
  const records = JSON.parse(await fs.readFile(path.resolve(process.cwd(), "../oppe/python-oppe.json"), "utf8"));
  const prisma = createPrismaClient(env.DATABASE_URL);
  try {
    const { count } = await prisma.pythonOppeQuestion.createMany({ data: records, skipDuplicates: true });
    console.log(`Inserted ${count} Python OPPE questions, skipped ${records.length - count} existing`);
  } finally {
    await prisma.$disconnect();
  }
}

main().catch((error) => { console.error(error instanceof Error ? error.message : "OPPE import failed"); process.exitCode = 1; });
