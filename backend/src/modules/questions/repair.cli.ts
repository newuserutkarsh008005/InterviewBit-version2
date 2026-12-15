// Repairs rows written by the earlier, partial import. Dry run unless --apply is passed.
// It only: adds tests to questions that have none, hides tests that should be hidden,
// and fills expected answers (and the matching statement) that were stored as null.
import fs from "node:fs/promises";
import path from "node:path";
import { isDeepStrictEqual } from "node:util";
import { randomUUID } from "node:crypto";
import { loadEnvironment } from "../../config/environment.js";
import { createPrismaClient } from "../../config/database.js";

async function main() {
  if (process.env.NODE_ENV === "production") throw new Error("Repair is disabled when NODE_ENV=production");
  const args = process.argv.slice(2);
  if (args.some((arg) => arg !== "--apply")) throw new Error("Unknown argument. Only --apply is supported.");
  const apply = args.includes("--apply");
  const env = loadEnvironment();
  const prisma = createPrismaClient(env.DATABASE_URL);

  try {
    const directory = path.resolve(process.cwd(), "../question");
    const source = new Map<string, any>();
    for (const file of (await fs.readdir(directory)).filter((name) => name.endsWith(".json"))) {
      for (const record of JSON.parse(await fs.readFile(path.join(directory, file), "utf8"))) source.set(record.slug, record);
    }

    const questions = await prisma.question.findMany({
      where: { slug: { in: [...source.keys()] } },
      include: { testCases: true },
      orderBy: { slug: "asc" }
    });

    const newTests: any[] = [];
    const hideIds: string[] = [];
    const answers: { id: string; expected: any }[] = [];
    const statements: { id: string; statement: string }[] = [];
    const totals = { testsAdded: 0, testsHidden: 0, answersFilled: 0, statementsFixed: 0 };
    for (const question of questions) {
      const record = source.get(question.slug);
      const tests: any[] = (record.testCases ?? []).map((test: any, index: number) => ({ ...test, position: test.position ?? index + 1 }));
      const changes: string[] = [];

      if (question.testCases.length === 0 && tests.length) {
        newTests.push(...tests.map((test) => ({
          id: randomUUID(),
          questionId: question.id,
          position: test.position,
          category: test.category,
          isHidden: test.isHidden !== false,
          args: test.args ?? test.input,
          expected: test.expected ?? test.expectedOutput
        })));
        totals.testsAdded += tests.length;
        changes.push(`add ${tests.length} tests`);
      }

      let filled = 0;
      for (const row of question.testCases) {
        const test = tests.find((item) => item.position === row.position);
        // Never guess: the stored input must be the same test as the file's.
        if (!test || !isDeepStrictEqual(row.args, test.args ?? test.input)) continue;
        if (test.isHidden !== false && !row.isHidden) { hideIds.push(row.id); totals.testsHidden++; changes.push(`hide test ${row.position}`); }
        const answer = test.expected ?? test.expectedOutput;
        if (row.expected === null && answer != null) { answers.push({ id: row.id, expected: answer }); filled++; changes.push(`fill answer ${row.position}`); }
      }
      totals.answersFilled += filled;

      if (filled && question.statement.includes("-> null.") && question.statement !== record.statement) {
        statements.push({ id: question.id, statement: record.statement });
        totals.statementsFixed++;
        changes.push("fix statement examples");
      }

      if (changes.length) console.log(`${question.slug}: ${changes.join(", ")}`);
    }

    console.log(JSON.stringify(totals));
    if (!apply) return console.log("Dry run: nothing was written. Pass --apply to write.");
    // One transaction: any error, including a count mismatch, rolls everything back.
    await prisma.$transaction(async (tx) => {
      const added = await tx.questionTestCase.createMany({ data: newTests });
      const hidden = await tx.questionTestCase.updateMany({ where: { id: { in: hideIds }, isHidden: false }, data: { isHidden: true } });
      if (added.count !== newTests.length || hidden.count !== hideIds.length) {
        throw new Error(`Unexpected row counts: added ${added.count}, hidden ${hidden.count}`);
      }
      for (const { id, expected } of answers) await tx.questionTestCase.update({ where: { id }, data: { expected } });
      for (const { id, statement } of statements) await tx.question.update({ where: { id }, data: { statement } });
    }, { maxWait: 20_000, timeout: 60_000 });
    console.log("Applied in one transaction.");
  } finally {
    await prisma.$disconnect();
  }
}

main().catch((error) => { console.error(error); process.exitCode = 1; });
