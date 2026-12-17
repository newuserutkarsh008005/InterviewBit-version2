/* Administrators only: upload content, publish it, and switch a mode on. Every change is in the audit log. */
import { Router } from "express";
import { z } from "zod";
import type { PrismaClient } from "../../generated/prisma/client.js";
import type { Environment } from "../../config/environment.js";
import { guards, pageShape, parse } from "../../common/http.js";
import { requireRole } from "../auth/auth.middleware.js";
import { actorOf, audited } from "../admin/audit.js";
import { problem, uuidParam } from "../tracks/errors.js";
import { trackFor } from "../tracks/tracks.routes.js";
import { importContent } from "./import.js";

const csv = z.string().max(900_000).optional();
const importBody = z.strictObject({ questions: csv, passages: csv, resources: csv, papers: csv, apply: z.boolean() });
const STATUS = z.enum(["DRAFT", "PUBLISHED", "ARCHIVED"]);

export function createAdminContentRouter(prisma: PrismaClient, env: Environment) {
  const router = Router();
  const { auth, csrf } = guards(prisma, env);
  const read = [auth, requireRole("ADMIN")], write = [...read, csrf];
  const track = (slug: unknown) => trackFor(prisma, slug, "ADMIN");

  router.get("/admin/content", ...read, async (_req, res) => {
    const tracks = await prisma.track.findMany({ orderBy: { position: "asc" } });
    const data = await Promise.all(tracks.map(async (t) => {
      const [items, papers] = await Promise.all([
        prisma.item.groupBy({ by: ["status"], where: { skill: { trackId: t.id } }, _count: true }),
        prisma.paper.groupBy({ by: ["status"], where: { trackId: t.id }, _count: true })
      ]);
      const counts = (rows: Array<{ status: string; _count: number }>) => Object.fromEntries(STATUS.options.map((s) => [s, rows.find((r) => r.status === s)?._count ?? 0]));
      return { slug: t.slug, name: t.name, enabled: t.enabled, questions: counts(items), papers: counts(papers) };
    }));
    res.json({ data });
  });

  router.get("/admin/content/:track/items", ...read, async (req, res) => {
    const query = parse(res, z.object({ ...pageShape, status: STATUS.optional(), search: z.string().max(100).optional() }), req.query); if (!query) return;
    const t = await track(req.params.track);
    const where = { skill: { trackId: t.id }, ...(query.status && { status: query.status }), ...(query.search && { OR: [{ prompt: { contains: query.search, mode: "insensitive" as const } }, { externalId: { contains: query.search, mode: "insensitive" as const } }] }) };
    const [total, items] = await Promise.all([
      prisma.item.count({ where }),
      prisma.item.findMany({ where, orderBy: { externalId: "asc" }, skip: (query.page - 1) * query.limit, take: query.limit, include: { skill: { select: { name: true } } } })
    ]);
    res.json({ data: { total, page: query.page, limit: query.limit, items: items.map((i) => ({ id: i.id, externalId: i.externalId, skill: i.skill.name, type: i.type, prompt: i.prompt, options: i.options, answer: i.answer, explanation: i.explanation, difficulty: i.difficulty, status: i.status })) } });
  });

  router.post("/admin/content/:track/import", ...write, async (req, res) => {
    const input = parse(res, importBody, req.body); if (!input) return;
    const t = await track(req.params.track);
    const { apply, ...files } = input;
    const report = await importContent(prisma, t.id, files, apply);
    if (report.applied) await audited(prisma, actorOf(req), { action: "content.import", targetType: "track", targetId: t.id, summary: `Imported content into ${t.name}`, after: report.summary }, async () => null);
    res.json({ data: report });
  });

  router.post("/admin/content/:track/publish", ...write, async (req, res) => {
    const t = await track(req.params.track);
    const data = await audited<{ questions: number; papers: number }>(prisma, actorOf(req), (r) => ({ action: "content.publish", targetType: "track", targetId: t.id, summary: `Published ${r.questions} question(s) and ${r.papers} test(s) in ${t.name}`, after: r }), async (tx) => ({
      questions: (await tx.item.updateMany({ where: { status: "DRAFT", skill: { trackId: t.id } }, data: { status: "PUBLISHED" } })).count,
      papers: (await tx.paper.updateMany({ where: { status: "DRAFT", trackId: t.id }, data: { status: "PUBLISHED" } })).count
    }));
    res.json({ data });
  });

  router.put("/admin/content/items/:id", ...write, async (req, res) => {
    const input = parse(res, z.strictObject({ status: STATUS }), req.body); if (!input) return;
    const id = uuidParam(req.params.id, "Question");
    const item = await prisma.item.findUnique({ where: { id } });
    if (!item) throw problem(404, "ITEM_NOT_FOUND", "Question not found");
    await audited(prisma, actorOf(req), { action: "content.item", targetType: "item", targetId: id, summary: `Set question ${item.externalId} to ${input.status}`, before: { status: item.status }, after: input }, (tx) => tx.item.update({ where: { id }, data: input }));
    res.json({ data: { id, status: input.status } });
  });

  router.put("/admin/content/:track", ...write, async (req, res) => {
    const input = parse(res, z.strictObject({ enabled: z.boolean() }), req.body); if (!input) return;
    const t = await track(req.params.track);
    await audited(prisma, actorOf(req), { action: "content.track", targetType: "track", targetId: t.id, summary: `${input.enabled ? "Opened" : "Closed"} ${t.name} mode`, before: { enabled: t.enabled }, after: input }, (tx) => tx.track.update({ where: { id: t.id }, data: input }));
    res.json({ data: { slug: t.slug, enabled: input.enabled } });
  });

  return router;
}
