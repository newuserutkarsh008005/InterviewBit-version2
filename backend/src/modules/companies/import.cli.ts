import path from "node:path";
import { loadEnvironment } from "../../config/environment.js";
import { createPrismaClient } from "../../config/database.js";
import { importCompanies, readCompanies } from "./import.js";
import { recordImport } from "../admin/imports.js";

/** npm run companies:import -- <folder> [--dry-run]. Adds companies and company-question links; never deletes anything. */
async function main() {
  const args = process.argv.slice(2);
  const dry = args.includes("--dry-run");
  const folders = args.filter((arg) => arg !== "--dry-run");
  if (folders.length !== 1) throw new Error("Usage: companies:import -- <folder of company folders> [--dry-run]");
  if (process.env.NODE_ENV === "production") throw new Error("Company import is disabled when NODE_ENV=production");
  const env = loadEnvironment();
  if (!env.DATABASE_URL) throw new Error("DATABASE_URL is required");
  const companies = await readCompanies(path.resolve(folders[0]!));
  const prisma = createPrismaClient(env.DATABASE_URL);
  try {
    if (dry) {
      const total = companies.reduce((sum, c) => sum + c.links.length, 0);
      console.log(`Dry run: ${companies.length} company folders, ${total} listed questions. Nothing was written.`);
      return;
    }
    const startedAt = new Date();
    const summary = await importCompanies(prisma, companies);
    await recordImport(prisma, { kind: "companies", folderName: path.basename(path.resolve(folders[0]!)), startedAt, companies: summary.companiesWritten, links: summary.links, ignoredRows: summary.ignoredRows, summary: { companiesInFolder: summary.companiesInFolder, questionsWithCompanies: summary.questionsWithCompanies, questionsWithout: summary.questionsWithout.length } });
    console.log(JSON.stringify({ ...summary, questionsWithout: summary.questionsWithout.length ? summary.questionsWithout : undefined }, null, 2));
  } finally {
    await prisma.$disconnect();
  }
}

main().catch((error) => { console.error(error instanceof Error ? error.message : error); process.exitCode = 1; });
