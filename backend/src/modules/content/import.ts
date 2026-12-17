/*
 * Turns the four content files into rows. Everything is checked first; if any row is wrong, nothing is written. Rows are matched by their
 * own ids, so importing the same files again changes nothing twice. New questions and tests arrive as drafts.
 */
import type { Prisma, PrismaClient } from "../../generated/prisma/client.js";
import { RATING_BY_DIFFICULTY, toNumber, type GradedType } from "../tracks/grade.js";
import { parseCsv } from "./csv.js";

export type ContentFiles = { questions?: string; passages?: string; resources?: string; papers?: string };
export type Problem = { file: string; row: number; message: string };

const TYPES: Record<string, GradedType> = { single_choice: "SINGLE_CHOICE", single: "SINGLE_CHOICE", multi_choice: "MULTI_CHOICE", multi: "MULTI_CHOICE", numeric: "NUMERIC" };
const LETTERS = ["a", "b", "c", "d", "e", "f"];
export const slugify = (text: string) => text.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 80);
const httpsUrl = (value: string) => { try { return new URL(value).protocol === "https:"; } catch { return false; } };

type Question = { externalId: string; skill: string; passage: string; type: GradedType; prompt: string; options: string[]; answer: number[] | string; explanation: string; difficulty: "EASY" | "MEDIUM" | "HARD" };
type Skill = { slug: string; name: string; section: string };
type Res = { skill: string; kind: "VIDEO" | "NOTE" | "ARTICLE"; title: string; creator: string; url: string; language: string; priority: number };
type PaperRow = { slug: string; title: string; company: string; negativeMarking: boolean; sections: Array<{ name: string; durationSec: number; items: Array<{ id: string; marks: number; penalty: number }> }> };

export function readContent(files: ContentFiles) {
  const errors: Problem[] = [];
  const rows = (file: keyof ContentFiles) => {
    try { return files[file] ? parseCsv(files[file]!) : []; }
    catch (error) { errors.push({ file, row: 0, message: (error as Error).message }); return []; }
  };
  const skills = new Map<string, Skill>(), passages = new Map<string, string>(), questions = new Map<string, Question>();
  const resources = new Map<string, Res>(), papers = new Map<string, PaperRow>();
  const addResource = (r: Res) => { if (!resources.has(`${r.skill}|${r.url}`)) resources.set(`${r.skill}|${r.url}`, r); };

  rows("passages").forEach((r, i) => {
    if (!r.passage_id || !r.text) return errors.push({ file: "passages", row: i + 2, message: "passage_id and text are required" });
    passages.set(r.passage_id, r.text);
  });

  rows("questions").forEach((r, i) => {
    const bad = (message: string) => void errors.push({ file: "questions", row: i + 2, message });
    const type = TYPES[(r.type || "single_choice").toLowerCase()];
    const difficulty = (r.difficulty || "medium").toUpperCase() as Question["difficulty"];
    if (!r.id || !r.section || !r.skill || !r.question) return bad("id, section, skill and question are required");
    if (questions.has(r.id)) return bad(`id "${r.id}" is used twice`);
    if (!type) return bad("type must be single_choice, multi_choice or numeric");
    if (!(difficulty in RATING_BY_DIFFICULTY)) return bad("difficulty must be easy, medium or hard");
    const options: string[] = [];
    let answer: number[] | string = r.answer ?? "";
    if (type === "NUMERIC") {
      if (toNumber(answer) === null) return bad("answer must be a number");
    } else {
      const values = LETTERS.map((l) => r[`option_${l}`] ?? "");
      const count = values.findLastIndex((v) => v !== "") + 1;
      if (count < 2 || values.slice(0, count).includes("")) return bad("give at least two options, without gaps");
      options.push(...values.slice(0, count));
      const letters = [...new Set(String(answer).toLowerCase().split(/[\s,;|]+/).filter(Boolean))];
      const picked = letters.map((l) => LETTERS.indexOf(l));
      if (!picked.length || picked.some((n) => n < 0 || n >= count)) return bad("answer must be the letter of an option, such as b");
      if (type === "SINGLE_CHOICE" && picked.length !== 1) return bad("single_choice has exactly one answer");
      answer = picked.sort((a, b) => a - b);
    }
    const skill = slugify(r.skill);
    if (!skill) return bad("skill needs letters or numbers");
    const known = skills.get(skill);
    if (known && known.section !== r.section) return bad(`skill "${r.skill}" is in two sections`);
    skills.set(skill, { slug: skill, name: r.skill, section: r.section });
    questions.set(r.id, { externalId: r.id, skill, passage: r.passage_id ?? "", type, prompt: r.question, options, answer, explanation: r.explanation ?? "", difficulty });
    if (r.resource_url) {
      if (!httpsUrl(r.resource_url)) return bad("resource_url must start with https://");
      const video = /youtube\.com|youtu\.be/.test(r.resource_url);
      addResource({ skill, kind: video ? "VIDEO" : "ARTICLE", title: r.skill, creator: "", url: r.resource_url, language: "", priority: 100 });
    }
  });

  rows("resources").forEach((r, i) => {
    const bad = (message: string) => void errors.push({ file: "resources", row: i + 2, message });
    const kind = (r.kind || "video").toUpperCase() as Res["kind"];
    if (!r.skill || !r.title || !r.url) return bad("skill, title and url are required");
    if (!["VIDEO", "NOTE", "ARTICLE"].includes(kind)) return bad("kind must be video, note or article");
    if (!httpsUrl(r.url)) return bad("url must start with https://");
    const priority = r.priority ? Number(r.priority) : 100;
    if (!Number.isInteger(priority)) return bad("priority must be a whole number");
    const skill = slugify(r.skill);
    resources.set(`${skill}|${r.url}`, { skill, kind, title: r.title, creator: r.creator ?? "", url: r.url, language: r.language ?? "", priority });
  });

  rows("papers").forEach((r, i) => {
    const bad = (message: string) => void errors.push({ file: "papers", row: i + 2, message });
    const slug = slugify(r.paper ?? ""), minutes = Number(r.minutes), marks = r.marks ? Number(r.marks) : 1;
    if (!slug || !r.section || !r.question_id) return bad("paper, section and question_id are required");
    const negative = /^(yes|true|1)$/i.test(r.negative_marking ?? "");
    const paper = papers.get(slug) ?? { slug, title: r.title || r.paper!, company: r.company ?? "", negativeMarking: negative, sections: [] };
    papers.set(slug, paper);
    let section = paper.sections.find((s) => s.name === r.section);
    if (!section) {
      if (!(minutes > 0 && minutes <= 300)) return bad("minutes must be between 1 and 300 on the first row of each section");
      paper.sections.push(section = { name: r.section, durationSec: Math.round(minutes * 60), items: [] });
    }
    const penalty = r.penalty ? Number(r.penalty) : negative ? marks / 4 : 0;
    if (!(marks > 0) || !(penalty >= 0)) return bad("marks must be above 0 and penalty 0 or more");
    if (paper.sections.some((s) => s.items.some((x) => x.id === r.question_id))) return bad(`question "${r.question_id}" is in this paper twice`);
    section.items.push({ id: r.question_id, marks, penalty });
  });

  return { errors, skills, passages, questions, resources, papers };
}

export async function importContent(prisma: PrismaClient, trackId: string, files: ContentFiles, apply: boolean) {
  const content = readContent(files);
  const { errors, skills, passages, questions, resources, papers } = content;

  // checks that need what is already stored
  const [haveSkills, haveItems, havePassages, havePapers] = await Promise.all([
    prisma.skill.findMany({ where: { trackId } }),
    prisma.item.findMany({ where: { externalId: { in: [...questions.keys(), ...[...papers.values()].flatMap((p) => p.sections.flatMap((s) => s.items.map((i) => i.id)))] } }, include: { skill: true } }),
    prisma.passage.findMany({ where: { trackId } }),
    prisma.paper.findMany({ where: { slug: { in: [...papers.keys()] } } })
  ]);
  const skillSlugs = new Set([...haveSkills.map((s) => s.slug), ...skills.keys()]);
  const passageIds = new Set([...havePassages.map((p) => p.externalId), ...passages.keys()]);
  const itemIds = new Set([...haveItems.filter((i) => i.skill.trackId === trackId).map((i) => i.externalId), ...questions.keys()]);
  for (const item of haveItems) if (item.skill.trackId !== trackId) errors.push({ file: "questions", row: 0, message: `id "${item.externalId}" already belongs to another mode` });
  for (const paper of havePapers) if (paper.trackId !== trackId) errors.push({ file: "papers", row: 0, message: `paper "${paper.slug}" already belongs to another mode` });
  for (const q of questions.values()) if (q.passage && !passageIds.has(q.passage)) errors.push({ file: "questions", row: 0, message: `question "${q.externalId}" names a passage that does not exist: ${q.passage}` });
  for (const r of resources.values()) if (!skillSlugs.has(r.skill)) errors.push({ file: "resources", row: 0, message: `no skill called "${r.skill}"` });
  for (const p of papers.values()) for (const s of p.sections) for (const i of s.items) if (!itemIds.has(i.id)) errors.push({ file: "papers", row: 0, message: `paper "${p.slug}" uses a question that does not exist: ${i.id}` });

  const existing = new Set(haveItems.map((i) => i.externalId));
  const summary = {
    skills: [...skills.keys()].filter((slug) => !haveSkills.some((s) => s.slug === slug)).length,
    passages: passages.size,
    newQuestions: [...questions.keys()].filter((id) => !existing.has(id)).length,
    updatedQuestions: [...questions.keys()].filter((id) => existing.has(id)).length,
    resources: resources.size, papers: papers.size
  };
  if (errors.length || !apply) return { applied: false, errors: errors.slice(0, 100), summary };

  await prisma.$transaction(async (tx) => {
    for (const skill of skills.values()) await tx.skill.upsert({ where: { trackId_slug: { trackId, slug: skill.slug } }, create: { trackId, ...skill }, update: { name: skill.name, section: skill.section } });
    for (const [externalId, text] of passages) await tx.passage.upsert({ where: { trackId_externalId: { trackId, externalId } }, create: { trackId, externalId, text }, update: { text } });
    const skillId = new Map((await tx.skill.findMany({ where: { trackId } })).map((s) => [s.slug, s.id]));
    const passageId = new Map((await tx.passage.findMany({ where: { trackId } })).map((p) => [p.externalId, p.id]));
    for (const q of questions.values()) {
      const data = { skillId: skillId.get(q.skill)!, passageId: q.passage ? passageId.get(q.passage)! : null, type: q.type, prompt: q.prompt, options: q.options, answer: q.answer as Prisma.InputJsonValue, explanation: q.explanation, difficulty: q.difficulty, rating: RATING_BY_DIFFICULTY[q.difficulty] };
      await tx.item.upsert({ where: { externalId: q.externalId }, create: { externalId: q.externalId, ...data }, update: data });
    }
    for (const r of resources.values()) {
      const { skill, ...data } = r, id = skillId.get(skill)!;
      await tx.learningResource.upsert({ where: { skillId_url: { skillId: id, url: r.url } }, create: { skillId: id, ...data }, update: data });
    }
    const itemId = new Map((await tx.item.findMany({ where: { externalId: { in: [...itemIds] } }, select: { id: true, externalId: true } })).map((i) => [i.externalId, i.id]));
    for (const p of papers.values()) {
      const data = { title: p.title, company: p.company, negativeMarking: p.negativeMarking };
      const paper = await tx.paper.upsert({ where: { slug: p.slug }, create: { slug: p.slug, trackId, ...data }, update: data });
      await tx.paperSection.deleteMany({ where: { paperId: paper.id } });
      for (const [position, s] of p.sections.entries()) {
        await tx.paperSection.create({ data: { paperId: paper.id, name: s.name, position, durationSec: s.durationSec, items: { create: s.items.map((i, at) => ({ itemId: itemId.get(i.id)!, position: at, marks: i.marks, penalty: i.penalty })) } } });
      }
    }
  }, { timeout: 120_000, maxWait: 10_000 });
  return { applied: true, errors: [], summary };
}
