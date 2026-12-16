import { Router } from "express";
import { z } from "zod";
import type { PrismaClient } from "../../generated/prisma/client.js";
import type { Environment } from "../../config/environment.js";
import { fail, guards, pageShape, parse } from "../../common/http.js";
import { LeaderboardError, LeaderboardService } from "./leaderboard.service.js";

export function createLeaderboardRouter(prisma: PrismaClient, env: Environment) {
  const router = Router();
  const { auth, csrf } = guards(prisma, env);
  const service = new LeaderboardService(prisma, env.LEADERBOARD_MIN_RATED_ACTIVITIES);
  const run = (work: (req: any, res: any) => Promise<unknown>) => async (req: any, res: any) => {
    try { await work(req, res); }
    catch (error) {
      if (error instanceof LeaderboardError) return void fail(res, error.status, error.code, error.message, error.details);
      throw error;
    }
  };

  // Listed users only, and only after sign-in: the ranking is not exposed to anonymous visitors or crawlers.
  router.get("/leaderboard", auth, run(async (req, res) => {
    const query = parse(res, z.object({ ...pageShape, limit: z.coerce.number().int().min(1).max(50).default(20) }).strict(), req.query);
    if (!query) return;
    res.json({ data: await service.list(req.user!.id, query.page, query.limit) });
  }));

  router.get("/leaderboard/users/:id", auth, run(async (req, res) => {
    const id = parse(res, z.object({ id: z.string().uuid() }).strict(), req.params);
    const query = parse(res, z.object({ tz: z.coerce.number().int().min(-840).max(840).default(0) }).strict(), req.query);
    if (!id || !query) return;
    res.json({ data: await service.profile(req.user!.id, id.id, query.tz) });
  }));

  router.get("/leaderboard/me", auth, run(async (req, res) => {
    res.json({ data: await service.me({ id: req.user!.id, name: (req.user as any).name, rating: (req.user as any).rating, status: (req.user as any).status }) });
  }));

  router.get("/users/me/leaderboard-preference", auth, run(async (req, res) => {
    res.json({ data: await service.preference(req.user!.id) });
  }));

  router.patch("/users/me/leaderboard-preference", auth, csrf, run(async (req, res) => {
    const body = parse(res, z.object({ visible: z.boolean().optional(), leaderboardName: z.string().max(100).nullable().optional() }).strict()
      .refine((value) => value.visible !== undefined || value.leaderboardName !== undefined, { message: "Send visible, leaderboardName or both" }), req.body);
    if (!body) return;
    res.json({ data: await service.update(req.user!.id, body) });
  }));

  return router;
}
