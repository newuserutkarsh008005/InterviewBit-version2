// Import logic for the question bank: the JSON files are the source, PostgreSQL is where questions are served from.
// Insert-only. Nothing here updates or deletes an existing row.
import { randomUUID } from "node:crypto";
import type { createPrismaClient } from "../../config/database.js";

function enumDifficulty(value: string) {
  const normalized = String(value).toUpperCase();
  return normalized === "HARD" ? "HARD" : normalized === "MEDIUM" ? "MEDIUM" : "EASY";
}
function enumRarity(value: string) {
  const normalized = String(value).toUpperCase();
  return normalized === "RARE" ? "RARE" : normalized === "UNCOMMON" ? "UNCOMMON" : "COMMON";
}
function testCategory(value: string) {
  const normalized = String(value).toUpperCase();
  return ["NORMAL", "EDGE", "BOUNDARY", "CORNER", "STRESS", "RANDOM"].includes(normalized) ? normalized : "NORMAL";
}

// linkedlist.json gives topic, subtopic and pattern as bare slugs.
export function named(value: any) {
  if (typeof value !== "string") return value;
  return { slug: value, name: value.split("-").map((word) => word.charAt(0).toUpperCase() + word.slice(1)).join(" ") };
}

// Fail before the first write: the import is not transactional.
export function validate(records: any[]) {
  const problems: string[] = [];
  const slugs = new Set<string>();
  for (const record of records) {
    if (slugs.has(record.slug)) problems.push(`Duplicate slug: ${record.slug}`);
    slugs.add(record.slug);
    for (const key of ["topic", "subtopic", "pattern"]) {
      if (!record[key]?.slug) problems.push(`Missing ${key} slug in ${record.slug}`);
    }
    for (const [index, test] of (record.testCases ?? []).entries()) {
      if ((test.expected ?? test.expectedOutput) == null) problems.push(`Missing expected output in ${record.slug}, test ${index + 1}`);
    }
  }
  if (problems.length) throw new Error(problems.join("\n"));
}

export type ImportDb = Pick<ReturnType<typeof createPrismaClient>, "topic" | "subtopic" | "pattern" | "question">;

/** Inserts the given records (already validated and normalised with `named`), skipping slugs in `existing`. Never updates or deletes. */
export async function insertQuestions(prisma: ImportDb, records: any[], existing: Set<string> = new Set()) {
  let inserted = 0;
  for (const record of records) {
    if (existing.has(record.slug)) continue;
    const topicSlug = record.topic.slug;
    // Topics, subtopics and patterns are shared parents: reuse them unchanged.
    const topic = (await prisma.topic.findUnique({ where: { slug: topicSlug } }))
      ?? (await prisma.topic.create({ data: { id: randomUUID(), slug: topicSlug, name: record.topic.name } }));
    // Slugs are globally unique, but the data reuses some names across topics.
    const scoped = async (find: (slug: string) => Promise<{ id: string; topicId: string } | null>, slug: string) => {
      const match = await find(slug);
      if (!match || match.topicId === topic.id) return { slug, match };
      const namespaced = `${topicSlug}-${slug}`;
      return { slug: namespaced, match: await find(namespaced) };
    };
    const sub = await scoped((slug) => prisma.subtopic.findUnique({ where: { slug } }), record.subtopic.slug);
    const subtopic = sub.match
      ?? (await prisma.subtopic.create({ data: { id: randomUUID(), topicId: topic.id, slug: sub.slug, name: record.subtopic.name } }));
    const pat = await scoped((slug) => prisma.pattern.findUnique({ where: { slug } }), record.pattern.slug);
    const pattern = pat.match
      ?? (await prisma.pattern.create({ data: { id: randomUUID(), topicId: topic.id, slug: pat.slug, name: record.pattern.name } }));

    const questionData: any = {
      slug: record.slug,
      title: record.title,
      statement: record.statement,
      constraints: JSON.stringify(record.constraints ?? []),
      difficulty: enumDifficulty(record.difficulty),
      rating: record.rating ?? 1200,
      rarity: enumRarity(record.rarity),
      adaptiveWeight: record.adaptiveWeight ?? 1,
      status: String(record.status).toUpperCase() === "ACTIVE" ? "PUBLISHED" : "DRAFT",
      topicId: topic.id,
      subtopicId: subtopic.id,
      patternId: pattern.id,
      sourceUrl: record.sourceUrl,
      functionName: record.functionName ?? "solution",
      signature: record.signature ?? {},
      starterCode: record.starterCode ?? {},
      referenceSolution: record.referenceSolution ?? null,
      expectedTimeComplexity: record.expectedTimeComplexity ?? "O(n)",
      expectedSpaceComplexity: record.expectedSpaceComplexity ?? "O(1)",
      acceptableApproaches: record.acceptableApproaches?.map((item: any) => String(item.name ?? item)) ?? [],
      concepts: record.concepts ?? [],
      prerequisites: record.prerequisites ?? [],
      commonMistakes: record.commonMistakes ?? [],
      edgeCaseConcepts: record.edgeCaseConcepts ?? [],
      interviewerIntent: record.interviewerIntent ?? "",
      skillsEvaluated: record.skillsEvaluated ?? [],
      failureModes: record.failureModes ?? [],
      difficultyDimensions: record.difficultyDimensions ?? {},
      subPattern: record.subPattern ?? null,
      resources: record.resources ?? null
    };

    // One nested create, so a question is never left without its test cases.
    await prisma.question.create({
      data: {
        id: randomUUID(),
        ...questionData,
        testCases: {
          create: (record.testCases ?? []).map((test: any, index: number) => ({
            id: randomUUID(),
            position: test.position ?? index + 1,
            category: testCategory(test.category) as any,
            isHidden: test.isHidden !== false,
            args: test.args ?? test.stdin ?? test.input ?? [],
            expected: test.expected ?? test.expectedOutput
          }))
        }
      }
    });
    inserted++;
  }
  return inserted;
}

