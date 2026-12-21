/*
 * The OPPE test as an administrator runs it: add questions, then choose which are in the test and how long it lasts.
 * The choice is one AppSetting row. Every write records an audit row in the same transaction.
 */
import { randomUUID } from "node:crypto";
import type { Router } from "express";
import { z } from "zod";
import type { Environment } from "../../config/environment.js";
import type { PrismaClient } from "../../generated/prisma/client.js";
import { parse } from "../../common/http.js";
import { actorOf, audited } from "../admin/audit.js";
import { AdminError, handler } from "../admin/errors.js";
import { adminGuards } from "../admin/guard.js";
import type { OnlineCompilerProvider } from "../execution/onlinecompiler.provider.js";
import { buildJob, PYTHON_RUNNER, readReport } from "./judge.js";

const KEY = "oppe_test";
const NAV_KEY = "oppe_nav_featured";
// `id` changes with every save, so a finished attempt belongs to the test it was taken on.
const testSchema = z.object({ id: z.string(), name: z.string().trim().min(1).max(120), startsAt: z.iso.datetime(), minutes: z.number().int().min(5).max(480), slugs: z.array(z.string().max(200)).min(1).max(50) });

/** One shared window: everyone finishes at the same moment. The grace covers a submission sent in the last seconds. */
export function testPhase(test: { startsAt: string; minutes: number }, now = Date.now()) {
  const start = Date.parse(test.startsAt);
  return now < start ? "upcoming" : now < start + test.minutes * 60_000 + 30_000 ? "open" : "ended";
}

export async function readTest(prisma: PrismaClient) {
  const row = await prisma.appSetting.findUnique({ where: { key: KEY } });
  const parsed = testSchema.safeParse(row?.value);
  return parsed.success ? parsed.data : null;
}

export async function readNavFeatured(prisma: PrismaClient) {
  const row = await prisma.appSetting.findUnique({ where: { key: NAV_KEY } }).catch(() => undefined);
  return row === undefined || row === null ? true : row.value === true;
}

const questionSchema = z.object({
  title: z.string().trim().min(3).max(200),
  kind: z.enum(["FUNCTION", "PROGRAM"]),
  functionName: z.string().trim().regex(/^([A-Za-z_]\w*)?$/).max(100).default(""),
  statement: z.string().trim().min(10).max(20_000),
  solution: z.string().min(1).max(50_000),
  cases: z.array(z.object({ input: z.string().max(5000), hidden: z.boolean() })).min(1).max(50)
}).refine((q) => q.kind === "PROGRAM" || q.functionName, { message: "A function question needs a function name", path: ["functionName"] })
  .refine((q) => q.cases.some((c) => !c.hidden), { message: "Add at least one sample case that students can see", path: ["cases"] });

/** The parameter list of the solution's function, so the starter matches it. */
const parameters = (solution: string, name: string) => new RegExp(`^def ${name}\\s*\\((.*)\\)\\s*(->.*)?:`, "m").exec(solution)?.[1] ?? "";

export function registerAdmin(router: Router, prisma: PrismaClient, env: Environment, provider: OnlineCompilerProvider) {
  const { read, write } = adminGuards(prisma, env);

  router.get("/admin", ...read, handler(async (_req, res) => {
    const questions = await prisma.pythonOppeQuestion.findMany({ orderBy: [{ exam: "asc" }, { section: "asc" }, { problem: "asc" }], select: { slug: true, title: true, exam: true, kind: true } });
    res.json({ data: { questions, test: await readTest(prisma) } });
  }));

  router.put("/admin/nav-feature", ...write, handler(async (req, res) => {
    const body = parse(res, z.strictObject({ visible: z.boolean() }), req.body); if (!body) return;
    const before = await readNavFeatured(prisma);
    await audited(prisma, actorOf(req), { action: "oppe.nav-feature.change", targetType: "setting", targetId: NAV_KEY, summary: `Python OPPE navbar feature ${body.visible ? "enabled" : "disabled"}`, before: { visible: before }, after: { visible: body.visible } },
      (tx) => tx.appSetting.upsert({ where: { key: NAV_KEY }, create: { key: NAV_KEY, value: body.visible, updatedBy: req.user!.id }, update: { value: body.visible, updatedBy: req.user!.id } }));
    res.json({ data: { visible: body.visible } });
  }));

  router.put("/admin/test", ...write, handler(async (req, res) => {
    const body = parse(res, z.object({ name: testSchema.shape.name, startsAt: testSchema.shape.startsAt, minutes: testSchema.shape.minutes, slugs: testSchema.shape.slugs }), req.body); if (!body) return;
    const slugs = [...new Set(body.slugs)];
    if (await prisma.pythonOppeQuestion.count({ where: { slug: { in: slugs } } }) !== slugs.length) throw new AdminError(400, "QUESTION_NOT_FOUND", "A chosen question no longer exists");
    const value = { id: randomUUID(), name: body.name, startsAt: body.startsAt, minutes: body.minutes, slugs };
    await audited(prisma, actorOf(req), { action: "oppe.test.save", targetType: "setting", targetId: KEY, summary: `Set the OPPE test "${body.name}": ${slugs.length} questions, ${body.minutes} minutes from ${body.startsAt}`, after: value },
      (tx) => tx.appSetting.upsert({ where: { key: KEY }, create: { key: KEY, value, updatedBy: req.user!.id }, update: { value, updatedBy: req.user!.id } }));
    res.json({ data: value });
  }));

  // Only the test goes; its questions stay for the next one.
  router.delete("/admin/test", ...write, handler(async (req, res) => {
    const test = await readTest(prisma);
    await audited(prisma, actorOf(req), { action: "oppe.test.delete", targetType: "setting", targetId: KEY, summary: `Deleted the OPPE test${test ? ` "${test.name}"` : ""}`, before: test },
      (tx) => tx.appSetting.deleteMany({ where: { key: KEY } }));
    res.json({ data: null });
  }));

  // The solution is run once to find each expected answer, so the admin never types them and a broken question cannot be saved.
  router.post("/admin/questions", ...write, handler(async (req, res) => {
    const body = parse(res, questionSchema, req.body); if (!body) return;
    if (env.EXECUTION_PROVIDER !== "onlinecompiler") throw new AdminError(503, "EXECUTION_PROVIDER_DISABLED", "Code execution is not enabled");
    const job = buildJob(body.solution, body.kind, body.cases.map((c) => ({ ...c, expected: "" })));
    const raw = await provider.run({ language: "python", sourceCode: PYTHON_RUNNER, stdin: job.stdin });
    const report = readReport(String(raw.output ?? ""), job.marker);
    if (report?.compile) throw new AdminError(400, "SOLUTION_FAILED", `Your solution does not compile. ${report.compile}`);
    if (report?.results?.length !== body.cases.length) throw new AdminError(400, "SOLUTION_FAILED", "Your solution did not finish every test case");
    const testCases = report.results.map((result, i) => {
      if (!result.ok) throw new AdminError(400, "SOLUTION_FAILED", `Your solution failed on test case ${i + 1}. ${result.error}`);
      return { ...body.cases[i]!, expected: result.value!.replace(/\n+$/, "") };
    });

    const base = body.title.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 80) || "question";
    const question = await audited<{ slug: string; title: string }>(prisma, actorOf(req), (q) => ({ action: "oppe.question.create", targetType: "oppeQuestion", targetId: q.slug, summary: `Added the OPPE question "${q.title}"` }), async (tx) => {
      const last = await tx.pythonOppeQuestion.aggregate({ where: { exam: "ADMIN" }, _max: { problem: true } });
      return tx.pythonOppeQuestion.create({
        data: {
          slug: `${base}-${randomUUID().slice(0, 6)}`, exam: "ADMIN", section: 1, problem: (last._max.problem ?? 0) + 1, title: body.title, kind: body.kind,
          functionName: body.kind === "FUNCTION" ? body.functionName : null, statement: body.statement,
          starterCode: body.kind === "FUNCTION" ? `def ${body.functionName}(${parameters(body.solution, body.functionName)}):\n    pass` : "# Read the input and print the output\n",
          examples: testCases.filter((c) => !c.hidden).map((c) => ({ input: c.input, output: c.expected })), testCases
        },
        select: { slug: true, title: true }
      });
    });
    res.status(201).json({ data: question });
  }));
}
