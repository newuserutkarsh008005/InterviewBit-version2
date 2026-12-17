import type { PrismaClient } from "../../generated/prisma/client.js";
import type { RoadmapFile } from "./load.js";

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
        // topics are matched by id too, so a student's ticks survive an edit of the wording
        const topicIds: string[] = [];
        for (const [i, topic] of stage.topics.entries()) {
          const mine = `${stage.id}-t${i + 1}`;
          const v = topic.video;
          const fields = { stageId: saved.id, parentId: null, title: topic.title, position: i, videoTitle: v?.title ?? null, videoCreator: v?.creator ?? null, videoLanguage: v?.language ?? null, videoUrl: v?.url ?? null, videoStatus: v ? upper(v.status) : null };
          const parent = await tx.roadmapTopic.upsert({ where: { externalId: mine }, update: fields, create: { externalId: mine, ...fields } });
          topicIds.push(mine);
          for (const [j, sub] of topic.subtopics.entries()) {
            const subId = `${mine}-s${j + 1}`;
            const sf = { stageId: saved.id, parentId: parent.id, title: sub, position: j, videoTitle: null, videoCreator: null, videoLanguage: null, videoUrl: null, videoStatus: null };
            await tx.roadmapTopic.upsert({ where: { externalId: subId }, update: sf, create: { externalId: subId, ...sf } });
            topicIds.push(subId);
          }
        }
        await tx.roadmapTopic.deleteMany({ where: { stageId: saved.id, externalId: { notIn: topicIds } } });
        for (const [i, task] of stage.tasks.entries()) {
          const fields = { stageId: saved.id, kind: upper(task.kind), title: task.title, brief: task.brief, rubric: task.rubric, position: i };
          await tx.roadmapTask.upsert({ where: { externalId: task.id }, update: fields, create: { externalId: task.id, ...fields } });
          tasks++;
        }
        await tx.roadmapTask.deleteMany({ where: { stageId: saved.id, externalId: { notIn: stage.tasks.map((t) => t.id) } } });
        const ids = stage.unlockQuestions.map((_, i) => `${stage.id}-q${i + 1}`);
        for (const [i, q] of stage.unlockQuestions.entries()) {
          const fields = { stageId: saved.id, prompt: q.question, options: q.options, answer: q.answer, explanation: q.explanation };
          await tx.roadmapQuestion.upsert({ where: { externalId: ids[i]! }, update: fields, create: { externalId: ids[i]!, ...fields } });
          questions++;
        }
        await tx.roadmapQuestion.deleteMany({ where: { stageId: saved.id, externalId: { notIn: ids } } });
      }
    }
    // positions were written negative first so that reordering cannot collide with the unique index; make them real now
    await tx.$executeRaw`UPDATE "RoadmapSection" SET "position" = -"position" WHERE "roadmapId" = ${roadmap.id}::uuid AND "position" < 0`;
    await tx.$executeRaw`UPDATE "RoadmapStage" SET "position" = -"position" WHERE "roadmapId" = ${roadmap.id}::uuid AND "position" < 0`;
    return { roadmap: roadmap.slug, stages: position, tasks, questions };
  }, { timeout: 60_000 });
}
