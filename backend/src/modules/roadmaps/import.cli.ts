import fs from "node:fs/promises";
import path from "node:path";
import { loadEnvironment } from "../../config/environment.js";
import { createPrismaClient } from "../../config/database.js";
import { readRoadmap } from "./load.js";
import { importRoadmap } from "./import.js";
import { lengthTell } from "./logic.js";

/** npm run roadmaps:import -- ../docs/roadmap/fullstack.json [--check] */
async function main() {
  const args = process.argv.slice(2);
  const check = args.includes("--check");
  const files = args.filter((a) => !a.startsWith("--"));
  if (!files.length) throw new Error("Give the roadmap file to import, for example ../docs/roadmap/fullstack.json");
  for (const file of files) {
    const { roadmap, errors } = readRoadmap(JSON.parse(await fs.readFile(path.resolve(process.cwd(), file), "utf8")));
    if (!roadmap) throw new Error(`Nothing was written. ${file} has ${errors.length} problem(s):\n${errors.join("\n")}`);
    const stages = roadmap.sections.reduce((n, s) => n + s.stages.length, 0);
    // Warn about stages whose tests could be passed by choosing the longest option.
    for (const section of roadmap.sections) for (const stage of section.stages) {
      const tell = lengthTell(stage.unlockQuestions);
      if (tell > 0.4) console.warn(`warning: ${stage.id}: the correct option is clearly the longest in ${Math.round(tell * 100)}% of questions. Rewrite the wrong options at a similar length.`);
    }
    if (check) { console.log(`${file}: valid, ${stages} stages`); continue; }
    if (process.env.NODE_ENV === "production") throw new Error("Roadmap import is disabled when NODE_ENV=production");
    const env = loadEnvironment();
    if (!env.DATABASE_URL) throw new Error("DATABASE_URL is required");
    const prisma = createPrismaClient(env.DATABASE_URL);
    try { console.log(await importRoadmap(prisma, roadmap)); } finally { await prisma.$disconnect(); }
  }
}
main().catch((error) => { console.error(error.message ?? error); process.exitCode = 1; });
