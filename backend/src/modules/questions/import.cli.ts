import fs from "node:fs/promises";
import path from "node:path";
import { loadEnvironment } from "../../config/environment.js";
import { createPrismaClient } from "../../config/database.js";
import { insertQuestions, named, validate } from "./import.js";
import { recordImport } from "../admin/imports.js";

async function main() {
  // Insert-only. Existing questions are never updated.
  const args = process.argv.slice(2);
  const skipExisting = args.includes("--skip-existing");
  if (args.some((arg) => arg !== "--skip-existing")) throw new Error(`Unknown argument. Only --skip-existing is supported.`);
  if (process.env.NODE_ENV === "production") throw new Error("Question import is disabled when NODE_ENV=production");
  const env = loadEnvironment();
  if (!env.DATABASE_URL) throw new Error("DATABASE_URL is required");
  const directory = path.resolve(process.cwd(), "../question");
  const files = (await fs.readdir(directory)).filter((file) => file.endsWith(".json")).sort();
  const records: any[] = [];
  for (const file of files) records.push(...JSON.parse(await fs.readFile(path.join(directory, file), "utf8")));
  for (const record of records) {
    for (const key of ["topic", "subtopic", "pattern"]) record[key] = named(record[key]);
  }
  validate(records);
  const prisma = createPrismaClient(env.DATABASE_URL);
  let inserted = 0;

  try {
    const found = await prisma.question.findMany({
      where: { slug: { in: records.map((record) => record.slug) } },
      select: { slug: true }
    });
    const existing = new Set(found.map((question) => question.slug));
    if (existing.size && !skipExisting) {
      throw new Error(`Nothing was written. ${existing.size} slugs already exist:\n${[...existing].sort().join("\n")}\nUse --skip-existing to insert only the others.`);
    }

    const startedAt = new Date();
    inserted = await insertQuestions(prisma, records, existing);
    await recordImport(prisma, { kind: "questions", folderName: "question", startedAt, summary: { inserted, skippedExisting: existing.size, files: files.length } });
    console.log(`Inserted ${inserted} questions, skipped ${existing.size} existing`);
  } finally {
    await prisma.$disconnect();
  }
}

main().catch((error) => { console.error(error instanceof Error ? error.message : "Question import failed"); process.exitCode = 1; });
