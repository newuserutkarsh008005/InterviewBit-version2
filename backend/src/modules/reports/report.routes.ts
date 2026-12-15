import { Router } from "express";
import { z } from "zod";
import type { PrismaClient } from "../../generated/prisma/client.js";
import type { Environment } from "../../config/environment.js";
import { fail, guards, pageShape, parse } from "../../common/http.js";
import { timeoutExecutor } from "../interviews/executor.js";
import { InterviewService } from "../interviews/interview.service.js";
import { detailedReport } from "./report.js";

export function createReportRouter(prisma: PrismaClient, env: Environment) {
  const router = Router();
  const { auth } = guards(prisma, env);
  const service = new InterviewService(prisma, timeoutExecutor(env));

  /* Listing never generates anything; a report is created the first time it is opened. */
  router.get("/", auth, async (req, res) => {
    const query = parse(res, z.object(pageShape), req.query);
    if (!query) return;
    const where = { userId: req.user!.id, status: { in: ["COMPLETED" as const, "EXPIRED" as const] } };
    const [rows, total] = await Promise.all([
      prisma.interview.findMany({ where, include: { reports: true }, orderBy: { createdAt: "desc" }, skip: (query.page - 1) * query.limit, take: query.limit }),
      prisma.interview.count({ where })
    ]);
    const items = rows.map((row) => {
      const summary = row.reports?.summary as any;
      return { interviewId: row.id, mode: row.mode, status: row.status, createdAt: row.createdAt, completedAt: row.completedAt, generated: Boolean(row.reports), totals: summary?.totals ?? null, accuracy: summary?.accuracy ?? null, ratingDelta: summary?.rating?.delta ?? null };
    });
    res.json({ data: { items, ...query, total } });
  });

  router.get("/:interviewId", auth, async (req, res) => {
    const id = String(req.params.interviewId);
    if (!z.string().uuid().safeParse(id).success) return fail(res, 404, "INTERVIEW_NOT_FOUND", "Interview not found");
    const report = await detailedReport(service, req.user!.id, id);
    if (!report) return fail(res, 404, "INTERVIEW_NOT_FOUND", "Interview not found");
    res.json({ data: report });
  });

  /* The report as a download. JSON is the whole report; CSV is the question results. */
  router.post("/:interviewId/export", auth, guards(prisma, env).csrf, async (req, res) => {
    const body = parse(res, z.strictObject({ format: z.enum(["json", "csv"]).default("json") }), req.body);
    if (!body) return;
    const id = String(req.params.interviewId);
    if (!z.string().uuid().safeParse(id).success) return fail(res, 404, "INTERVIEW_NOT_FOUND", "Interview not found");
    const report = await detailedReport(service, req.user!.id, id);
    if (!report) return fail(res, 404, "INTERVIEW_NOT_FOUND", "Interview not found");
    const filename = `interviewbit-report-${id}.${body.format}`;
    res.setHeader("Content-Disposition", `attachment; filename="${filename}"`);
    if (body.format === "json") return void res.json({ data: report });
    const cell = (value: unknown) => /^[=+\-@\t\r]/.test(String(value ?? "")) ? `'${value}` : String(value ?? "");
    const rows = [["position", "slug", "title", "difficulty", "status", "attempts", "timeSpentSec", "finalVerdict"],
      ...(report.summary as any).questions.map((item: any) => ["position", "slug", "title", "difficulty", "status", "attempts", "timeSpentSec", "finalVerdict"].map((key) => item[key]))];
    res.type("text/csv").send(rows.map((row) => row.map((value: unknown) => `"${cell(value).replace(/"/g, '""')}"`).join(",")).join("\n") + "\n");
  });

  return router;
}
