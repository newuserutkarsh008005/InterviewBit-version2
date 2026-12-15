import { randomUUID } from "node:crypto";
import type { PrismaClient } from "../../generated/prisma/client.js";
import { isMissingSchema } from "../../common/http.js";
import { BehaviourError, BehaviourService } from "../behaviour/behaviour.service.js";
import { InterviewService } from "../interviews/interview.service.js";
import type { TimeoutExecutor } from "../interviews/timeout.js";
import { LIMITATIONS, publicScores, scoreStress, STRESS_SCORING_VERSION } from "./scoring.js";

export class StressMetricsService {
  private behaviour: BehaviourService;
  private interviews: InterviewService;
  constructor(private prisma: PrismaClient, executor?: TimeoutExecutor) {
    this.behaviour = new BehaviourService(prisma);
    this.interviews = new InterviewService(prisma, executor);
  }

  /**
   * The five scores of a finished Stress interview. Calculated the first time they are asked for after the interview finished and its final
   * code was judged, then stored and never recalculated: later reads return the stored row, so a number cannot drift and an old interview
   * keeps the scoring version it was calculated under. Two requests at once store one row (the unique key decides) and both return it.
   */
  private async scores(userId: string, interviewId: string) {
    const input = await this.interviews.finishedStress(userId, interviewId);
    if (!input) return null;
    const { interview, questions } = input;

    const stored = await this.stored(interviewId);
    if (stored) return { interview, questions, row: stored, persisted: true };

    // Focus comes from the Phase 3 summary, which evaluates a finished interview as of the moment it ended.
    const monitoring = await this.behaviour.summary(userId, interviewId).catch((error) => {
      if (error instanceof BehaviourError && error.code === "FEATURE_UNAVAILABLE") return null;
      throw error;
    });
    const focus = monitoring ? monitoring.focus : { score: null, policy: "focus-v1.0", provisional: true, evaluatedAt: null, reason: "Behavioural monitoring data is not available", evidence: null };
    const behaviourPart = monitoring ?? { monitored: false, counts: {}, warnings: [] };
    const { scores, evidenceSummary } = scoreStress(interview as never, questions, focus as never, behaviourPart);
    const calculatedAt = new Date();
    const row = { id: randomUUID(), interviewId, userId, scoringVersion: STRESS_SCORING_VERSION, ...scores, calculatedAt, evidenceSummary };

    // If the focus data could not be read, the result is shown but not stored, so it is calculated again once the data can be read.
    if (!monitoring) return { interview, questions, row, persisted: false };
    try {
      await this.prisma.stressMetric.createMany({ data: [{ ...row, evidenceSummary: evidenceSummary as never }], skipDuplicates: true });
    } catch (error) {
      if (isMissingSchema(error)) return { interview, questions, row, persisted: false };
      throw error;
    }
    return { interview, questions, row: (await this.stored(interviewId)) ?? row, persisted: true };
  }

  private async stored(interviewId: string) {
    try { return await this.prisma.stressMetric.findUnique({ where: { interviewId_scoringVersion: { interviewId, scoringVersion: STRESS_SCORING_VERSION } } }); }
    catch (error) { if (isMissingSchema(error)) return null; throw error; }
  }

  async metrics(userId: string, interviewId: string) {
    const found = await this.scores(userId, interviewId);
    return found && publicScores(found.row as never, found.interview.status, found.persisted);
  }

  /** The complete report: the scores and their evidence, the question timeline, the behavioural summary and the labelled limitations. */
  async report(userId: string, interviewId: string) {
    const found = await this.scores(userId, interviewId);
    if (!found) return null;
    const { interview, questions, row, persisted } = found;
    const scores = publicScores(row as never, interview.status, persisted);
    const behaviour = await this.behaviour.summary(userId, interviewId).catch((error) => {
      if (error instanceof BehaviourError && error.code === "FEATURE_UNAVAILABLE") return null;
      throw error;
    });
    const config = (interview.configuration ?? {}) as { timeout?: { outcome?: string | null }; interruptions?: Array<{ grantedSec: number }> };
    const reached = questions.filter((item: any) => item.startedAt || item.attempts > 0);
    const solved = questions.filter((item: any) => item.status === "SOLVED");
    const verdicts = (item: any) => {
      const counts: Record<string, number> = {};
      for (const submission of item.submissions) if (submission.kind === "SUBMIT" && submission.status === "COMPLETED" && submission.verdict) counts[submission.verdict] = (counts[submission.verdict] ?? 0) + 1;
      return counts;
    };
    return {
      ...scores,
      summary: {
        durationSec: interview.durationSec, startedAt: interview.startedAt,
        endedAt: interview.status === "COMPLETED" ? interview.completedAt : interview.expiresAt,
        endReason: interview.status === "COMPLETED" ? "COMPLETED" : "TIMEOUT",
        questionsAssigned: questions.length, questionsReached: reached.length, questionsSolved: solved.length,
        officialAttempts: questions.reduce((sum: number, item: any) => sum + item.attempts, 0),
        timeoutOutcome: config.timeout?.outcome ?? null,
        technicalExtensionSec: (config.interruptions ?? []).reduce((sum, event) => sum + event.grantedSec, 0)
      },
      // Only questions the candidate reached, in order. Verdict counts only: no code, tests or reference solutions.
      questions: reached.map((item: any) => ({
        position: item.position, slug: item.question.slug, title: item.question.title, difficulty: item.question.difficulty,
        stage: item.selectionReason?.stage?.name ?? null, fallback: item.selectionReason?.fallback?.label ?? null,
        status: item.status, attempts: item.attempts, timeSpentSec: item.timeSpentSec, verdicts: verdicts(item)
      })),
      behaviour: behaviour && {
        monitored: behaviour.monitored, counts: behaviour.counts, warnings: behaviour.warnings, events: behaviour.events,
        note: "Client-reported browser signals. Not verified, and not proof of misconduct."
      },
      limitations: LIMITATIONS
    };
  }
}
