import { randomUUID } from "node:crypto";
import type { PrismaClient } from "../../generated/prisma/client.js";
import type { RoadmapFile } from "./load.js";

type Row = { externalId: string; stageId: string; [field: string]: unknown };
type Table = { findMany(args: any): Promise<any[]>; createMany(args: any): Promise<unknown>; update(args: any): Promise<unknown>; deleteMany(args: any): Promise<unknown> };

/** Makes a stage's rows in one table match `wanted`: new ones are inserted together, changed ones updated, and ones no longer wanted removed. Returns the row count. */
async function syncRows(table: Table, stageId: string, wanted: Row[], links: string[] = []) {
  const existing = new Map((await table.findMany({ where: { stageId } })).map((row) => [row.externalId as string, row]));
  const ids = new Map(wanted.map((row) => [row.externalId, existing.get(row.externalId)?.id ?? randomUUID()]));
  const toRow = (row: Row) => {
    const { parentExternal, ...fields } = row as Row & { parentExternal?: string | null };
    return links.length ? { ...fields, parentId: parentExternal ? ids.get(parentExternal)! : null } : fields;
  };
  const created = wanted.filter((row) => !existing.has(row.externalId));
  if (created.length) await table.createMany({ data: created.map((row) => ({ id: ids.get(row.externalId)!, ...toRow(row) })) });
  for (const row of wanted) {
    const old = existing.get(row.externalId);
    if (!old) continue;
    const next = toRow(row) as Record<string, unknown>;
    if (Object.keys(next).some((key) => JSON.stringify(old[key] ?? null) !== JSON.stringify(next[key] ?? null))) await table.update({ where: { id: old.id }, data: next });
  }
  await table.deleteMany({ where: { stageId, externalId: { notIn: wanted.map((row) => row.externalId) } } });
  return wanted.length;
}

const upper = <T extends string>(value: T) => value.toUpperCase() as Uppercase<T>;

/**
 * Writes a roadmap file to the database, safe to run again. Stages, tasks and questions are matched by their ids, so student progress survives an edit.
 * Questions removed from the file are removed from the bank; tests already taken keep their own copy.
 */
export async function importRoadmap(prisma: PrismaClient, file: RoadmapFile) {
  return prisma.$transaction(async (tx) => {
    const roadmap = await tx.roadmap.upsert({ where: { slug: file.track }, update: { title: file.title }, create: { slug: file.track, title: file.title, summary: file.source ? `Based on: ${file.source}` : "" } });
    let position = 0, tasks = 0, questions = 0;
    for (const [sectionIndex, section] of file.sections.entries()) {
      const savedSection = await tx.roadmapSection.upsert({
        where: { roadmapId_slug: { roadmapId: roadmap.id, slug: section.id } },
        update: { title: section.title, objective: section.objective, milestone: section.milestone, weeks: section.weeks, position: -(sectionIndex + 1) },
        create: { roadmapId: roadmap.id, slug: section.id, title: section.title, objective: section.objective, milestone: section.milestone, weeks: section.weeks, position: -(sectionIndex + 1) }
      });
      for (const stage of section.stages) {
        position++;
        const data = { sectionId: savedSection.id, title: stage.title, topics: stage.topics.map((t) => t.title), position: -position };
        const saved = await tx.roadmapStage.upsert({ where: { roadmapId_slug: { roadmapId: roadmap.id, slug: stage.id } }, update: data, create: { roadmapId: roadmap.id, slug: stage.id, ...data } });
        await tx.roadmapResource.deleteMany({ where: { stageId: saved.id } });
        await tx.roadmapResource.createMany({ data: stage.resources.map((r, i) => ({ stageId: saved.id, kind: upper(r.kind), creator: r.creator, language: r.language, topic: r.topic, url: r.url, status: upper(r.status), position: i })) });
        // Topics, tasks and questions are matched by id, so a student's ticks survive an edit of the wording. They are read once and written
        // in batches (a query per row is far too slow over a network); a row is only updated when it actually changed.
        const topicRows: Row[] = [];
        for (const [i, topic] of stage.topics.entries()) {
          const mine = `${stage.id}-t${i + 1}`;
          const v = topic.video;
          topicRows.push({ externalId: mine, parentExternal: null, stageId: saved.id, title: topic.title, position: i, videoTitle: v?.title ?? null, videoCreator: v?.creator ?? null, videoLanguage: v?.language ?? null, videoUrl: v?.url ?? null, videoStatus: v ? upper(v.status) : null });
          for (const [j, sub] of topic.subtopics.entries()) topicRows.push({ externalId: `${mine}-s${j + 1}`, parentExternal: mine, stageId: saved.id, title: sub, position: j, videoTitle: null, videoCreator: null, videoLanguage: null, videoUrl: null, videoStatus: null });
        }
        await syncRows(tx.roadmapTopic, saved.id, topicRows, ["parentExternal"]);
        tasks += await syncRows(tx.roadmapTask, saved.id, stage.tasks.map((task, i): Row => ({ externalId: task.id, stageId: saved.id, kind: upper(task.kind), title: task.title, brief: task.brief, rubric: task.rubric, position: i })));
        questions += await syncRows(tx.roadmapQuestion, saved.id, stage.unlockQuestions.map((q, i): Row => ({ externalId: `${stage.id}-q${i + 1}`, stageId: saved.id, prompt: q.question, options: q.options, answer: q.answer, explanation: q.explanation })));
      }
    }
    // positions were written negative first so that reordering cannot collide with the unique index; make them real now
    await tx.$executeRaw`UPDATE "RoadmapSection" SET "position" = -"position" WHERE "roadmapId" = ${roadmap.id}::uuid AND "position" < 0`;
    await tx.$executeRaw`UPDATE "RoadmapStage" SET "position" = -"position" WHERE "roadmapId" = ${roadmap.id}::uuid AND "position" < 0`;
    return { roadmap: roadmap.slug, stages: position, tasks, questions };
  }, { maxWait: 30_000, timeout: 300_000 });
}
