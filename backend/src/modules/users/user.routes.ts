import { Router } from "express";
import { z } from "zod";
import type { PrismaClient } from "../../generated/prisma/client.js";
import type { Environment } from "../../config/environment.js";
import { guards, isMissingSchema, parse, FeatureUnavailableError } from "../../common/http.js";
import { loadAttempts, solveSummary, streaks } from "../analytics/activity.js";

/** The only account fields a client ever receives. */
export const publicUser = (user: any) => ({
  id: user.id, email: user.email, name: user.name, avatarUrl: user.avatarUrl, role: user.role,
  status: user.status, rating: user.rating, createdAt: user.createdAt, lastLoginAt: user.lastLoginAt
});

export const DEFAULT_PREFERENCES = { language: "python", theme: "system", editorFontSize: 14, defaultDurationSec: 3600, weeklyGoal: 5 };
const preferenceSchema = z.strictObject({
  language: z.enum(["python", "javascript"]),
  theme: z.enum(["system", "light", "dark"]),
  editorFontSize: z.number().int().min(10).max(24),
  defaultDurationSec: z.number().int().min(300).max(7200),
  weeklyGoal: z.number().int().min(1).max(100)
}).partial();

const profileSchema = z.strictObject({
  name: z.string().trim().min(1).max(100),
  avatarUrl: z.string().url().max(500).startsWith("https://").nullable()
}).partial().refine((value) => Object.keys(value).length > 0, "Nothing to update");

const unavailable = (error: unknown): never => {
  if (isMissingSchema(error)) throw new FeatureUnavailableError("Preferences need a database migration that has not been applied");
  throw error;
};

export function createUserRouter(prisma: PrismaClient, env: Environment) {
  const router = Router();
  const { auth, csrf } = guards(prisma, env);

  router.get("/me", auth, (req, res) => { res.json({ data: publicUser(req.user) }); });

  router.patch("/me", auth, csrf, async (req, res) => {
    const data = parse(res, profileSchema, req.body);
    if (!data) return;
    res.json({ data: publicUser(await prisma.user.update({ where: { id: req.user!.id }, data })) });
  });

  router.get("/me/preferences", auth, async (req, res) => {
    const stored = await prisma.userPreference.findUnique({ where: { userId: req.user!.id } }).catch(unavailable);
    res.json({ data: { ...DEFAULT_PREFERENCES, ...(stored?.data as object ?? {}) } });
  });

  router.patch("/me/preferences", auth, csrf, async (req, res) => {
    const changes = parse(res, preferenceSchema, req.body);
    if (!changes) return;
    const userId = req.user!.id;
    const stored = await prisma.userPreference.findUnique({ where: { userId } }).catch(unavailable);
    const data = { ...(stored?.data as object ?? {}), ...changes };
    await prisma.userPreference.upsert({ where: { userId }, create: { userId, data }, update: { data } });
    res.json({ data: { ...DEFAULT_PREFERENCES, ...data } });
  });

  router.get("/me/statistics", auth, async (req, res) => {
    const userId = req.user!.id;
    const [attempts, interviews] = await Promise.all([
      loadAttempts(prisma, userId),
      prisma.interview.groupBy({ by: ["status"], where: { userId }, _count: true })
    ]);
    const summary = solveSummary(attempts);
    res.json({
      data: {
        rating: (req.user as any).rating,
        memberSince: (req.user as any).createdAt,
        questionsAttempted: summary.attempted.size,
        questionsSolved: summary.solved.size,
        officialSubmissions: summary.submissions,
        accuracy: summary.accuracy,
        interviews: Object.fromEntries(interviews.map((row) => [row.status, row._count])),
        streak: streaks(attempts)
      }
    });
  });

  return router;
}
