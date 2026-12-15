/*
 * Stress sessions are interviews with mode STRESS, so they are created, run and reported through /interviews
 * (POST /interviews, GET /interviews?mode=STRESS, /interviews/:id/stress). What is new here is the configuration
 * and the long-term view across sessions.
 */
import { Router } from "express";
import type { PrismaClient } from "../../generated/prisma/client.js";
import type { Environment } from "../../config/environment.js";
import { z } from "zod";
import { fail, guards } from "../../common/http.js";
import { InterviewError } from "../interviews/interview.service.js";
import { timeoutExecutor } from "../interviews/executor.js";
import { StressMetricsService } from "./stress.metrics.service.js";
import { stressMetrics, STRESS_POLICY, STRESS_POLICY_LEGACY } from "../interviews/metrics.js";
import { STRESS_SELECTION_POLICY, STRESS_STAGES } from "../interviews/stages.js";
import { INTERRUPTION_POLICY } from "../interviews/timeout.js";
import { DISCLOSURE, FOCUS_POLICY, LIMITS } from "../behaviour/policy.js";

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
      // The two definitions of timeManagement are never averaged together: this is the current version only (see timeManagementByPolicy).
      timeManagement: { ...mean(history.filter((item) => item.policyVersion === STRESS_POLICY).map((item) => item.timeManagement.score)), policyVersion: STRESS_POLICY }
    },
    timeManagementByPolicy: Object.fromEntries([STRESS_POLICY, STRESS_POLICY_LEGACY].map((version) => [version, mean(history.filter((item) => item.policyVersion === version).map((item) => item.timeManagement.score))])),
    history: history.map((item) => ({ interviewId: item.interviewId, createdAt: item.createdAt, status: item.status, policyVersion: item.policyVersion, ...Object.fromEntries(KEYS.map((key) => [key, item[key].score])), timeManagement: item.timeManagement.score }))
  };
}

export function createStressRouter(prisma: PrismaClient, env: Environment) {
  const router = Router();
  const { auth } = guards(prisma, env);
  const metrics = new StressMetricsService(prisma, timeoutExecutor(env));
  const notFound = (res: any) => fail(res, 404, "INTERVIEW_NOT_FOUND", "Interview not found");
  const metric = (work: (userId: string, id: string) => Promise<unknown>) => async (req: any, res: any) => {
    if (!z.string().uuid().safeParse(String(req.params.id)).success) return void notFound(res);
    try {
      const result = await work(req.user!.id, String(req.params.id));
      if (!result) return void notFound(res);
      res.json({ data: result });
    } catch (error) {
      if (error instanceof InterviewError) return void fail(res, error.status, error.code, error.message);
      throw error;
    }
  };

  router.get("/stress/config", (_req, res) => {
    const definitions = stressMetrics({ startedAt: null, durationSec: null, configuration: { stress: { metrics: STRESS_POLICY } } }, []);
    const legacy = stressMetrics({ startedAt: null, durationSec: null }, []);
    res.json({
      data: {
        policyVersion: STRESS_POLICY,
        create: "POST /api/v1/interviews with {\"mode\":\"STRESS\"}",
        durationSec: { default: 2700, min: 300, max: 7200 },
        questionsPerSession: "Assigned one at a time, when the next is needed, from the stage the clock is in",
        selectionPolicy: STRESS_SELECTION_POLICY,
        stages: STRESS_STAGES.map(({ number, name, difficulty, from, to }) => ({ number, name, difficulty, fromFraction: from, shareOfTimer: Math.round((to - from) * 100) / 100 })),
        selection: "By stage, never by your weak areas or rating. Each stage serves its own difficulty (Easy, Medium, then Hard); with no active Hard question a Medium one stands in, labelled as a fallback. Within a difficulty, questions you have not been served in an earlier Stress session come first, then a fixed order that differs for every interview, so sessions do not repeat the same sequence.",
        monitoring: {
          required: "Acknowledge the disclosure with POST /interviews/{id}/monitoring/acknowledge before starting; start answers 409 MONITORING_ACKNOWLEDGEMENT_REQUIRED otherwise.",
          disclosure: DISCLOSURE,
          events: "POST /interviews/{id}/behavior-events, batches of at most " + LIMITS.maxBatchEvents + " events and " + LIMITS.maxBatchBytes + " bytes; each event has its own sequenceNumber, so a retry is safe.",
          warnings: "Returned by the ingestion call: tab switches at the 1st, 3rd and 5th; fullscreen exits at the 1st, 2nd to 4th (increasing) and 5th. The session never ends because of them.",
          focusScore: { policy: FOCUS_POLICY.version, provisional: FOCUS_POLICY.provisional, readFrom: "GET /interviews/{id}/behavior-summary", note: "Computed by the server from the stored events; a score sent by the client is rejected. Inactivity is never counted." }
        },
        pause: "A Stress interview cannot be paused (409 PAUSE_NOT_ALLOWED); the clock runs without a break. Skipping is limited to 3 questions set aside at once (409 SKIP_LIMIT_REACHED).",
        completion: "The interview completes itself when the final question is accepted, nothing further can be assigned, and no skipped question is still open.",
        navigation: "Skip sets the current question aside and return brings a skipped question back. Neither changes the stage, which follows the clock.",
        timeout: "The latest saved snapshot of the question being worked on is submitted for judging when the timer runs out.",
        interruptions: { policy: INTERRUPTION_POLICY.version, perInterruptionMaxSec: INTERRUPTION_POLICY.perInterruptionMaxSec, perSessionMaxSec: INTERRUPTION_POLICY.perSessionMaxSec, counts: "Only failures of the execution platform that the server verified: the provider rejecting our key or quota, answering 503, or being unreachable when an independent check also fails, or a question with no usable tests. Candidate-code errors, provider request timeouts, unreadable results and lost connections never extend the timer." },
        metrics: [...KEYS.map((key) => ({ key, definition: definitions[key].definition })), { key: "timeManagement", definition: definitions.timeManagement.definition }],
        previousPolicies: [{ policyVersion: STRESS_POLICY_LEGACY, appliesTo: "Stress interviews created before stress-v1.1; they keep it", differsIn: { key: "timeManagement", definition: legacy.timeManagement.definition } }],
        notMeasured: ["Idle time and keystroke activity are not recorded", "These figures describe submission timing only. They are not a psychological or medical assessment and say nothing about honesty."]
      }
    });
  });

  // The five independent scores of a finished Stress interview, and the complete report built on them.
  router.get("/interviews/:id/stress/metrics", auth, metric((userId, id) => metrics.metrics(userId, id)));
  router.get("/interviews/:id/stress/report", auth, metric((userId, id) => metrics.report(userId, id)));

  router.get(["/stress/analytics", "/analytics/pressure"], auth, async (req, res) => { res.json({ data: await stressSummary(prisma, req.user!.id) }); });
  return router;
}
