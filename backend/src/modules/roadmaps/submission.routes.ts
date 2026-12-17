/*
 * Project submissions: a student hands in a public GitHub repository for one of a stage's projects and the AI reviews it against the project's rubric.
 * The review is feedback. It never opens a stage or changes a rating; only the stage test does that.
 */
import { Router } from "express";
import { z } from "zod";
import type { PrismaClient } from "../../generated/prisma/client.js";
import type { Environment } from "../../config/environment.js";
import { FeatureUnavailableError, guards, parse } from "../../common/http.js";
import { AiProviderError, createAiProvider, type AiProvider } from "../ai/gemini.provider.js";
import { withCallLog } from "../ai/call-log.js";
import { GitHub, parseRepoUrl, RepoError } from "./github.js";
import { buildPrompt, parseReview, ReviewError, type RubricItem } from "./review.js";
import { statusOf } from "./logic.js";
import { ANSWER_MAX, InterviewError, parseMarks, parseQuestions, questionPrompt, scorePrompt, type Marked, type Question } from "./interview.js";

const problem = (status: number, code: string, message: string, extra?: object) => Object.assign(new Error(message), { status, code, ...extra });
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const DAY = 24 * 60 * 60_000;
const STALE_MS = 6 * 60_000;
const answersBody = z.strictObject({ answers: z.array(z.strictObject({ id: z.string().regex(/^q\d{1,2}$/), text: z.string().max(ANSWER_MAX) })).min(1).max(10) });

type IRow = { id: string; submissionId: string; status: string; questions: unknown; answers: unknown; total: number | null; summary: string | null; error: string | null; createdAt: Date; finishedAt: Date | null };
/** Marks and feedback appear only once the interview is done. */
export const publicInterview = (row: IRow) => ({
  id: row.id, submission: row.submissionId, status: row.status.toLowerCase(), questions: row.questions ?? null,
  answers: row.status === "DONE" ? row.answers : null, total: row.total, summary: row.summary, error: row.error, createdAt: row.createdAt, finishedAt: row.finishedAt
});

const body = z.strictObject({
  repoUrl: z.string().trim().min(1).max(200),
  deployedUrl: z.string().trim().max(300).url().refine((u) => u.startsWith("https://"), "The deployed address must start with https://").optional()
});

type Row = { id: string; taskId: string; repoUrl: string; deployedUrl: string | null; status: string; criteria: unknown; total: number | null; summary: string | null; error: string | null; createdAt: Date; finishedAt: Date | null };
export const publicSubmission = (row: Row, taskExternalId?: string) => ({
  id: row.id, task: taskExternalId, repoUrl: row.repoUrl, deployedUrl: row.deployedUrl, status: row.status.toLowerCase(),
  total: row.total, summary: row.summary, criteria: row.criteria ?? null, error: row.error, createdAt: row.createdAt, finishedAt: row.finishedAt
});

/** What a student reads when a review fails. Never the provider's or GitHub's own text. */
function failure(error: unknown): string {
  if (error instanceof RepoError) return error.message;
  if (error instanceof ReviewError || error instanceof InterviewError) return "The reviewer's answer could not be read. Try again.";
  if (error instanceof AiProviderError) return error.code === "PROVIDER_QUOTA" ? "The AI reviewer has reached its limit for now. Try again later." : "The AI reviewer is not available right now. Try again later.";
  return "The review could not be completed. Try again later.";
}

export function createProjectSubmissionRouter(prisma: PrismaClient, env: Environment, deps: { ai?: AiProvider | null; github?: GitHub } = {}) {
  const router = Router();
  const { auth, csrf } = guards(prisma, env);
  const ai = deps.ai === undefined ? withCallLog(createAiProvider(env, { timeoutMs: env.AI_EVALUATION_REQUEST_TIMEOUT, maxRetries: 1 }), prisma, "roadmap.review") : deps.ai;
  const github = deps.github ?? new GitHub({ token: env.GITHUB_TOKEN || undefined });

  // reviews run one after another, so a rush of submissions cannot spend the AI allowance or GitHub's limit all at once
  let tail: Promise<unknown> = Promise.resolve();
  const enqueue = (job: () => Promise<void>) => { tail = tail.then(job, job).catch(() => undefined); };

  async function review(id: string) {
    const sub = await prisma.roadmapSubmission.findUnique({ where: { id }, include: { task: true } });
    if (!sub || sub.status !== "REVIEWING" || !ai) return;
    try {
      const repo = parseRepoUrl(sub.repoUrl)!;
      const digest = await github.read(repo, { maxRepoKb: env.ROADMAP_REVIEW_MAX_REPO_KB, budgetChars: env.ROADMAP_REVIEW_MAX_INPUT_CHARS });
      if (!digest.files.length) throw new RepoError("REPO_EMPTY", "No readable source files were found in this repository");
      const rubric = sub.task.rubric as unknown as RubricItem[];
      const answer = await ai.generate(buildPrompt({ title: sub.task.title, brief: sub.task.brief, rubric }, digest, sub.deployedUrl), { json: true, maxOutputTokens: 2500 });
      const result = parseReview(answer.text, rubric, new Set(digest.tree));
      await prisma.roadmapSubmission.updateMany({ where: { id, status: "REVIEWING" }, data: { status: "DONE", criteria: result.criteria, total: result.total, summary: result.summary, model: ai.model, finishedAt: new Date() } });
    } catch (error) {
      await prisma.roadmapSubmission.updateMany({ where: { id, status: "REVIEWING" }, data: { status: "FAILED", error: failure(error), finishedAt: new Date() } }).catch(() => undefined);
    }
  }

  /** The repository again, for questions and marking. Failures become a short message for the student. */
  const readRepo = (repoUrl: string) => github.read(parseRepoUrl(repoUrl)!, { maxRepoKb: env.ROADMAP_REVIEW_MAX_REPO_KB, budgetChars: env.ROADMAP_REVIEW_MAX_INPUT_CHARS });
  const failInterview = (id: string, from: "PREPARING" | "SCORING", error: unknown) =>
    prisma.roadmapInterview.updateMany({ where: { id, status: from }, data: { status: "FAILED", error: failure(error), finishedAt: new Date() } }).catch(() => undefined);

  async function prepare(id: string) {
    const row = await prisma.roadmapInterview.findUnique({ where: { id }, include: { submission: { include: { task: true } } } });
    if (!row || row.status !== "PREPARING" || !ai) return;
    try {
      const digest = await readRepo(row.submission.repoUrl);
      const answer = await ai.generate(questionPrompt(row.submission.task, digest), { json: true, maxOutputTokens: 1500 });
      const questions = parseQuestions(answer.text, new Set(digest.tree));
      await prisma.roadmapInterview.updateMany({ where: { id, status: "PREPARING" }, data: { status: "ASKING", questions } });
    } catch (error) { await failInterview(id, "PREPARING", error); }
  }

  async function mark(id: string, answers: Array<{ id: string; text: string }>) {
    const row = await prisma.roadmapInterview.findUnique({ where: { id }, include: { submission: true } });
    if (!row || row.status !== "SCORING" || !ai) return;
    try {
      const questions = row.questions as unknown as Question[];
      const digest = await readRepo(row.submission.repoUrl);
      const answer = await ai.generate(scorePrompt(questions, answers, digest), { json: true, maxOutputTokens: 2000 });
      const result = parseMarks(answer.text, questions, answers);
      await prisma.roadmapInterview.updateMany({ where: { id, status: "SCORING" }, data: { status: "DONE", answers: result.marked, total: result.total, summary: result.summary, finishedAt: new Date() } });
    } catch (error) { await failInterview(id, "SCORING", error); }
  }

  async function taskFor(slug: unknown, taskId: unknown, userId: string, role: string | undefined) {
    const roadmap = typeof slug === "string" ? await prisma.roadmap.findUnique({ where: { slug } }) : null;
    if (!roadmap || (!roadmap.enabled && role !== "ADMIN")) throw problem(404, "ROADMAP_NOT_FOUND", "Roadmap not found");
    const task = typeof taskId === "string" ? await prisma.roadmapTask.findFirst({ where: { externalId: taskId, stage: { roadmapId: roadmap.id } }, include: { stage: true } }) : null;
    if (!task) throw problem(404, "TASK_NOT_FOUND", "Project not found");
    const progress = await prisma.roadmapProgress.findUnique({ where: { userId_stageId: { userId, stageId: task.stageId } } });
    return { task, status: statusOf(task.stage.position, progress?.status) };
  }

  router.post("/roadmaps/:slug/tasks/:task/submissions", auth, csrf, async (req, res) => {
    const input = parse(res, body, req.body); if (!input) return;
    if (!ai) throw new FeatureUnavailableError("Project reviews are not switched on yet");
    const userId = req.user!.id;
    const { task, status } = await taskFor(req.params.slug, req.params.task, userId, req.user!.role);
    if (status === "locked") throw problem(403, "STAGE_LOCKED", "Open this stage before submitting its projects");
    const repo = parseRepoUrl(input.repoUrl);
    if (!repo) throw problem(400, "INVALID_REPO_URL", "Give a public GitHub repository address, like https://github.com/name/project");

    const now = Date.now();
    const counted = { in: ["REVIEWING", "DONE"] as ("REVIEWING" | "DONE")[] };
    const [today, last, elsewhere] = await Promise.all([
      prisma.roadmapSubmission.count({ where: { userId, status: counted, createdAt: { gte: new Date(now - DAY) } } }),
      prisma.roadmapSubmission.findFirst({ where: { userId, taskId: task.id, status: counted }, orderBy: { createdAt: "desc" }, select: { createdAt: true, status: true } }),
      prisma.roadmapSubmission.findFirst({ where: { repoKey: repo.key, NOT: { userId, taskId: task.id }, status: { not: "FAILED" } }, select: { userId: true } })
    ]);
    if (elsewhere) throw problem(409, "REPO_IN_USE", elsewhere.userId === userId ? "You already used this repository for another project. Each project needs its own work" : "This repository was already handed in by another student");
    if (last?.status === "REVIEWING") throw problem(409, "REVIEW_RUNNING", "A review of this project is already running");
    if (last && now - last.createdAt.getTime() < DAY) throw problem(429, "TASK_COOLDOWN", "You can resubmit this project once a day", { details: { retryAt: new Date(last.createdAt.getTime() + DAY).toISOString() } });
    if (today >= env.ROADMAP_REVIEWS_PER_USER_PER_DAY) throw problem(429, "DAILY_LIMIT", "You have used today's project reviews. Try again tomorrow");

    const row = await prisma.roadmapSubmission.create({ data: { userId, taskId: task.id, repoUrl: repo.url, repoKey: repo.key, deployedUrl: input.deployedUrl ?? null } });
    enqueue(() => review(row.id));
    res.status(202).json({ data: publicSubmission(row, task.externalId) });
  });

  router.get("/roadmaps/:slug/tasks/:task/submissions", auth, async (req, res) => {
    const { task } = await taskFor(req.params.slug, req.params.task, req.user!.id, req.user!.role);
    await expireStale(req.user!.id);
    const rows = await prisma.roadmapSubmission.findMany({ where: { userId: req.user!.id, taskId: task.id }, orderBy: { createdAt: "desc" }, take: 10 });
    res.json({ data: { limit: env.ROADMAP_REVIEWS_PER_USER_PER_DAY, available: !!ai, submissions: rows.map((r) => publicSubmission(r, task.externalId)) } });
  });

  router.get("/roadmap-submissions/:id", auth, async (req, res) => {
    const id = String(req.params.id);
    await expireStale(req.user!.id);
    const row = UUID.test(id) ? await prisma.roadmapSubmission.findFirst({ where: { id, userId: req.user!.id }, include: { task: { select: { externalId: true } } } }) : null;
    if (!row) throw problem(404, "SUBMISSION_NOT_FOUND", "Submission not found");
    res.json({ data: publicSubmission(row, row.task.externalId) });
  });

  // The interview: questions from the student's own code, written answers, then marks. One at a time per reviewed project.
  router.post("/roadmap-submissions/:id/interview", auth, csrf, async (req, res) => {
    if (!ai) throw new FeatureUnavailableError("Project interviews are not switched on yet");
    const userId = req.user!.id, id = String(req.params.id);
    const sub = UUID.test(id) ? await prisma.roadmapSubmission.findFirst({ where: { id, userId } }) : null;
    if (!sub) throw problem(404, "SUBMISSION_NOT_FOUND", "Submission not found");
    if (sub.status !== "DONE") throw problem(409, "REVIEW_FIRST", "Get your project reviewed before the interview");
    await expireStaleInterviews(userId);
    const open = await prisma.roadmapInterview.findFirst({ where: { userId, submissionId: id, status: { in: ["PREPARING", "ASKING", "SCORING"] } } });
    if (open) throw problem(409, "INTERVIEW_OPEN", "Finish your current interview first");
    const today = await prisma.roadmapInterview.count({ where: { userId, status: { not: "FAILED" }, createdAt: { gte: new Date(Date.now() - DAY) } } });
    if (today >= env.ROADMAP_INTERVIEWS_PER_USER_PER_DAY) throw problem(429, "DAILY_LIMIT", "You have used today's project interviews. Try again tomorrow");
    const row = await prisma.roadmapInterview.create({ data: { userId, submissionId: id } });
    enqueue(() => prepare(row.id));
    res.status(202).json({ data: publicInterview(row) });
  });

  router.get("/roadmap-submissions/:id/interview", auth, async (req, res) => {
    const id = String(req.params.id);
    if (!UUID.test(id) || !(await prisma.roadmapSubmission.findFirst({ where: { id, userId: req.user!.id }, select: { id: true } }))) throw problem(404, "SUBMISSION_NOT_FOUND", "Submission not found");
    await expireStaleInterviews(req.user!.id);
    const row = await prisma.roadmapInterview.findFirst({ where: { userId: req.user!.id, submissionId: id }, orderBy: { createdAt: "desc" } });
    res.json({ data: { available: !!ai, limit: env.ROADMAP_INTERVIEWS_PER_USER_PER_DAY, interview: row ? publicInterview(row) : null } });
  });

  router.post("/roadmap-interviews/:id/answers", auth, csrf, async (req, res) => {
    const input = parse(res, answersBody, req.body); if (!input) return;
    const id = String(req.params.id);
    const row = UUID.test(id) ? await prisma.roadmapInterview.findFirst({ where: { id, userId: req.user!.id } }) : null;
    if (!row) throw problem(404, "INTERVIEW_NOT_FOUND", "Interview not found");
    const questions = (row.questions as unknown as Question[] | null) ?? [];
    const known = new Set(questions.map((q) => q.id));
    if (input.answers.some((a) => !known.has(a.id)) || new Set(input.answers.map((a) => a.id)).size !== input.answers.length) throw problem(400, "INVALID_REQUEST", "Answers must match the questions, once each");
    // closes the questions atomically, so a double send is refused rather than marked twice
    const closed = await prisma.roadmapInterview.updateMany({ where: { id, status: "ASKING" }, data: { status: "SCORING", answeredAt: new Date() } });
    if (!closed.count) throw problem(409, "NOT_ASKING", "This interview is not waiting for answers");
    enqueue(() => mark(id, input.answers.map((a) => ({ id: a.id, text: a.text.replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f]/g, "").trim() }))));
    res.status(202).json({ data: publicInterview({ ...row, status: "SCORING" }) });
  });

  router.get("/roadmap-interviews/:id", auth, async (req, res) => {
    const id = String(req.params.id);
    await expireStaleInterviews(req.user!.id);
    const row = UUID.test(id) ? await prisma.roadmapInterview.findFirst({ where: { id, userId: req.user!.id } }) : null;
    if (!row) throw problem(404, "INTERVIEW_NOT_FOUND", "Interview not found");
    res.json({ data: publicInterview(row) });
  });

  /** An interview stuck preparing or marking (the server restarted, say) is closed after a few minutes. Waiting for answers has no limit. */
  const expireStaleInterviews = async (userId: string) => {
    const cutoff = new Date(Date.now() - STALE_MS), data = { status: "FAILED" as const, error: "The interview did not finish. Start a new one.", finishedAt: new Date() };
    await prisma.roadmapInterview.updateMany({ where: { userId, status: "PREPARING", createdAt: { lt: cutoff } }, data });
    await prisma.roadmapInterview.updateMany({ where: { userId, status: "SCORING", answeredAt: { lt: cutoff } }, data });
  };

  /** A review that never finished (the server restarted, say) is closed after a few minutes so the student can try again. */
  const expireStale = (userId: string) => prisma.roadmapSubmission.updateMany({ where: { userId, status: "REVIEWING", createdAt: { lt: new Date(Date.now() - STALE_MS) } }, data: { status: "FAILED", error: "The review did not finish. Try again.", finishedAt: new Date() } });

  return router;
}
