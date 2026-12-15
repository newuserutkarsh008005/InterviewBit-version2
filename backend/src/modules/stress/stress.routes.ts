/*
 * Stress sessions are interviews with mode STRESS, so they are created, run and reported through /interviews
 * (POST /interviews, GET /interviews?mode=STRESS, /interviews/:id/stress). What is new here is the configuration
 * and the long-term view across sessions.
 */
import { Router } from "express";
import type { PrismaClient } from "../../generated/prisma/client.js";
import type { Environment } from "../../config/environment.js";
import { guards } from "../../common/http.js";
import { stressMetrics, STRESS_POLICY } from "../interviews/metrics.js";

const KEYS = ["pressureScore", "recoveryScore", "clutchScore", "panicScore"] as const;

export async function stressSummary(prisma: PrismaClient, userId: string) {
  const interviews = await prisma.interview.findMany({
    where: { userId, mode: "STRESS", status: { in: ["COMPLETED", "EXPIRED"] } }, orderBy: { createdAt: "desc" }, take: 50,
    include: { questions: { include: { submissions: true } } }
  });
  const history = interviews.map((interview) => ({ interviewId: interview.id, createdAt: interview.createdAt, status: interview.status, ...stressMetrics(interview, interview.questions) }));
  const mean = (values: Array<number | null>) => {
    const present = values.filter((value): value is number => value !== null);
    return { mean: present.length ? Math.round(present.reduce((sum, value) => sum + value, 0) / present.length) : null, sessions: present.length };
  };
  return {
    policyVersion: STRESS_POLICY,
    window: "The last 50 finished STRESS interviews",
    sessions: history.length,
    averages: {
      pressureScore: mean(history.map((item) => item.pressureScore.score)),
      recoveryScore: mean(history.map((item) => item.recoveryScore.score)),
      clutchScore: mean(history.map((item) => item.clutchScore.score)),
      panicScore: mean(history.map((item) => item.panicScore.score)),
      timeManagement: mean(history.map((item) => item.timeManagement.score))
    },
    history: history.map((item) => ({ interviewId: item.interviewId, createdAt: item.createdAt, status: item.status, ...Object.fromEntries(KEYS.map((key) => [key, item[key].score])), timeManagement: item.timeManagement.score }))
  };
}

export function createStressRouter(prisma: PrismaClient, env: Environment) {
  const router = Router();
  const { auth } = guards(prisma, env);

  router.get("/stress/config", (_req, res) => {
    const definitions = stressMetrics({ startedAt: null, durationSec: null }, []);
    res.json({
      data: {
        policyVersion: STRESS_POLICY,
        create: "POST /api/v1/interviews with {\"mode\":\"STRESS\"}",
        durationSec: { default: 2700, min: 300, max: 7200 },
        questionsPerSession: 3,
        selection: "The lowest-rated questions you have not seen, then closest rating",
        metrics: [...KEYS.map((key) => ({ key, definition: definitions[key].definition })), { key: "timeManagement", definition: definitions.timeManagement.definition }],
        notMeasured: ["Idle time and keystroke activity are not recorded", "These figures describe submission timing only. They are not a psychological or medical assessment and say nothing about honesty."]
      }
    });
  });

  router.get(["/stress/analytics", "/analytics/pressure"], auth, async (req, res) => { res.json({ data: await stressSummary(prisma, req.user!.id) }); });
  return router;
}
