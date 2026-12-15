import { readdirSync, readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

const directory = fileURLToPath(new URL("../../../question/", import.meta.url));
export const bank: any[] = readdirSync(directory).filter((name) => name.endsWith(".json"))
  .flatMap((name) => JSON.parse(readFileSync(directory + name, "utf8")));
export const bySlug = (slug: string) => bank.find((record) => record.slug === slug);
export const testsOf = (record: any) => record.testCases.map((test: any, index: number) => ({
  position: test.position ?? index + 1, args: test.args ?? test.input, expected: test.expected ?? test.expectedOutput, isHidden: test.isHidden !== false
}));

/**
 * The database is the source of the question bank, so a test database starts empty and needs the bank imported once.
 * Uses the importer's own insert path, insert-only: existing questions are left exactly as they are.
 */
export async function seedBank(prisma: any) {
  const { insertQuestions, named, validate } = await import("../../src/modules/questions/import.js");
  const records = structuredClone(bank);
  for (const record of records) for (const key of ["topic", "subtopic", "pattern"]) record[key] = named(record[key]);
  validate(records);
  const found = await prisma.question.findMany({ where: { slug: { in: records.map((record: any) => record.slug) } }, select: { slug: true } });
  return insertQuestions(prisma, records, new Set(found.map((row: any) => row.slug)));
}

/** The shape the question table returns, built from the JSON sources, for tests that run without a database. */
export function fakeQuestionDb() {
  const rows = bank.map((record, index) => {
    const entry = (value: any) => typeof value === "string" ? { slug: value, name: value } : { slug: value.slug, name: value.name };
    return {
      ...record, id: `id-${index}`, createdAt: new Date(index), constraints: JSON.stringify(record.constraints ?? []),
      status: String(record.status).toUpperCase() === "ACTIVE" ? "PUBLISHED" : "DRAFT",
      difficulty: String(record.difficulty).toUpperCase(), rarity: String(record.rarity ?? "COMMON").toUpperCase(),
      acceptableApproaches: (record.acceptableApproaches ?? []).map((item: any) => String(item.name ?? item)),
      topic: entry(record.topic), Subtopic: entry(record.subtopic), Pattern: entry(record.pattern),
      testCases: testsOf(record).map((test: any) => ({ ...test, category: "NORMAL" }))
    };
  });
  return { question: { findMany: async ({ where }: any) => rows.filter((row) => (!where.slug || row.slug === where.slug) && (!where.status || row.status === where.status)) } } as any;
}
