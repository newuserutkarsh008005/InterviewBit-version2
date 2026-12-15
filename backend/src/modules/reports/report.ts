/* The stored summary plus views derived from it, so the same report always reads the same. */
import type { InterviewService } from "../interviews/interview.service.js";

export function recommendationsFrom(summary: any) {
  const items: Array<{ action: string; evidence: string }> = [];
  for (const topic of summary.topics ?? []) {
    if (topic.solved < topic.questions) items.push({ action: `Practise ${topic.topic}`, evidence: `${topic.solved} of ${topic.questions} ${topic.topic} questions solved` });
  }
  for (const question of summary.questions ?? []) {
    if (question.status === "FAILED") items.push({ action: `Retry ${question.title}`, evidence: `Not solved after ${question.attempts} official submission(s)` });
    if (question.status === "SKIPPED") items.push({ action: `Attempt ${question.title}`, evidence: "No official submission was made" });
  }
  return items;
}

export async function detailedReport(service: InterviewService, userId: string, interviewId: string) {
  const report = await service.report(userId, interviewId);
  if (!report) return null;
  const summary = report.summary as any;
  const total = summary.timeSpentSec || 0;
  return {
    interviewId: report.interviewId,
    policyVersion: report.policyVersion,
    createdAt: report.createdAt,
    summary,
    timeDistribution: (summary.questions ?? []).map((item: any) => ({ position: item.position, slug: item.slug, timeSpentSec: item.timeSpentSec, share: total ? item.timeSpentSec / total : 0 })),
    recommendations: recommendationsFrom(summary)
  };
}
