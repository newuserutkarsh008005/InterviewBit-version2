// npm run content:import -w backend -- <mode> <folder> [--apply --confirm-host <database host>]
import fs from "node:fs/promises";
import path from "node:path";
import { loadEnvironment } from "../../config/environment.js";
import { createPrismaClient } from "../../config/database.js";
import { importContent, type ContentFiles } from "./import.js";

async function main() {
  const args = process.argv.slice(2);
  const apply = args.includes("--apply");
  const hostAt = args.indexOf("--confirm-host");
  const confirmed = hostAt >= 0 ? args[hostAt + 1] : undefined;
  const [mode, folder] = args.filter((a, i) => !a.startsWith("--") && (hostAt < 0 || i !== hostAt + 1));
  if (!mode || !folder) throw new Error("Usage: content:import -- <mode> <folder> [--apply --confirm-host <host>]");
  const env = loadEnvironment();
  if (!env.DATABASE_URL) throw new Error("DATABASE_URL is required");
  const host = new URL(env.DATABASE_URL).host;
  console.log(`Database: ${host}`);
  if (apply && confirmed !== host) throw new Error(`Nothing was written. To write to this database add: --confirm-host ${host}`);

  const base = path.resolve(process.env.INIT_CWD ?? process.cwd(), folder);
  const files: ContentFiles = {};
  for (const name of ["questions", "passages", "resources", "papers"] as const) {
    files[name] = await fs.readFile(path.join(base, `${name}.csv`), "utf8").catch((error) => (error.code === "ENOENT" ? undefined : Promise.reject(error)));
  }
  if (!Object.values(files).some(Boolean)) throw new Error(`No questions.csv, passages.csv, resources.csv or papers.csv in ${base}`);
  const prisma = createPrismaClient(env.DATABASE_URL);
  try {
    const track = await prisma.track.findUnique({ where: { slug: mode } });
    if (!track) throw new Error(`No mode called "${mode}"`);
    const report = await importContent(prisma, track.id, files, apply);
    console.log(JSON.stringify(report.summary));
    for (const e of report.errors) console.log(`${e.file}.csv${e.row ? ` row ${e.row}` : ""}: ${e.message}`);
    if (report.errors.length) process.exitCode = 1;
    else console.log(report.applied ? "Imported. New items are drafts until published in the Admin Console." : "Checked only. Add --apply to import.");
  } finally {
    await prisma.$disconnect();
  }
}

main().catch((error) => { console.error(error instanceof Error ? error.message : "Import failed"); process.exitCode = 1; });
