import fs from "node:fs/promises";
import path from "node:path";
import { randomUUID } from "node:crypto";
import { loadEnvironment } from "../../config/environment.js";
import { createPrismaClient } from "../../config/database.js";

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

async function main() {
  const env = loadEnvironment();
  const prisma = createPrismaClient(env.DATABASE_URL);
  const directory = path.resolve(process.cwd(), "../question");
  const files = (await fs.readdir(directory)).filter((file) => file.endsWith(".json"));
  let imported = 0;

  try {
    for (const file of files) {
      const records = JSON.parse(await fs.readFile(path.join(directory, file), "utf8"));
      for (const record of records) {
        const topicSlug = record.topic?.slug;
        if (!topicSlug) throw new Error(`Missing topic slug in ${record.slug}`);

        const tx = prisma;
        const topic = await tx.topic.upsert({
          where: { slug: topicSlug },
          update: { name: record.topic.name },
          create: { id: randomUUID(), slug: topicSlug, name: record.topic.name }
        });
        const subtopicExisting = await tx.subtopic.findUnique({ where: { slug: record.subtopic.slug } });
        const subtopic = subtopicExisting
          ? await tx.subtopic.update({ where: { id: subtopicExisting.id }, data: { name: record.subtopic.name } })
          : await tx.subtopic.create({ data: { id: randomUUID(), topicId: topic.id, slug: record.subtopic.slug, name: record.subtopic.name } });
        const patternExisting = await tx.pattern.findUnique({ where: { slug: record.pattern.slug } });
        const pattern = patternExisting
          ? await tx.pattern.update({ where: { id: patternExisting.id }, data: { name: record.pattern.name } })
          : await tx.pattern.create({ data: { id: randomUUID(), topicId: topic.id, slug: record.pattern.slug, name: record.pattern.name } });

        const existing = await tx.question.findUnique({ where: { slug: record.slug } });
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

        const question = existing
          ? await tx.question.update({ where: { id: existing.id }, data: questionData })
          : await tx.question.create({ data: { id: randomUUID(), ...questionData } });

        for (const test of record.testCases ?? []) {
          await tx.questionTestCase.upsert({
            where: { questionId_position: { questionId: question.id, position: test.position } },
            update: {
              category: testCategory(test.category) as any,
              isHidden: test.isHidden !== false && test.category !== "NORMAL",
              args: test.args ?? test.stdin ?? test.input ?? [],
              expected: test.expected ?? test.expectedOutput ?? null
            },
            create: {
              id: randomUUID(),
              questionId: question.id,
              position: test.position,
              category: testCategory(test.category) as any,
              isHidden: test.isHidden !== false && test.category !== "NORMAL",
              args: test.args ?? test.stdin ?? test.input ?? [],
              expected: test.expected ?? test.expectedOutput ?? null
            }
          });
        }
        imported++;
      }
    }
    console.log(`Imported or synchronized ${imported} questions`);
  } finally {
    await prisma.$disconnect();
  }
}

main().catch((error) => { console.error(error instanceof Error ? error.message : "Question import failed"); process.exitCode = 1; });
