/*
 * One view of everything a user has run or submitted, from interviews and practice.
 * Every analytics figure is computed from these rows; nothing is estimated.
 */
import type { PrismaClient } from "../../generated/prisma/client.js";
import { isMissingSchema } from "../../common/http.js";

export type Attempt = {
  id: string; source: "interview" | "practice"; slug: string; kind: string; language: string;
  status: string; verdict: string | null; passedTests: number | null; totalTests: number | null; createdAt: Date;
};

const SELECT = { id: true, kind: true, language: true, status: true, verdict: true, passedTests: true, totalTests: true, createdAt: true } as const;

export async function loadAttempts(prisma: PrismaClient, userId: string): Promise<Attempt[]> {
  const interview = await prisma.codeSubmission.findMany({
    where: { userId },
    select: { ...SELECT, interviewQuestion: { select: { question: { select: { slug: true } } } } }
  });
  let practice: any[] = [];
  try {
    practice = await prisma.practiceSubmission.findMany({ where: { userId }, select: { ...SELECT, questionSlug: true } });
  } catch (error) {
    if (!isMissingSchema(error)) throw error; // before the practice migration there is simply no practice history
  }
  return [
    ...interview.map(({ interviewQuestion, ...row }) => ({ ...row, source: "interview" as const, slug: interviewQuestion.question.slug })),
    ...practice.map(({ questionSlug, ...row }) => ({ ...row, source: "practice" as const, slug: questionSlug }))
  ].sort((a, b) => b.createdAt.getTime() - a.createdAt.getTime());
}

/** Official means a SUBMIT that was actually graded. RUN and provider failures never count. */
export const graded = (attempts: Attempt[]) => attempts.filter((row) => row.kind === "SUBMIT" && row.status === "COMPLETED");

export function solveSummary(attempts: Attempt[]) {
  const rows = graded(attempts);
  const attempted = new Set(rows.map((row) => row.slug));
  const solved = new Set(rows.filter((row) => row.verdict === "ACCEPTED").map((row) => row.slug));
  const accepted = rows.filter((row) => row.verdict === "ACCEPTED").length;
  return { attempted, solved, submissions: rows.length, accepted, accuracy: rows.length ? accepted / rows.length : null };
}

const day = (date: Date) => date.toISOString().slice(0, 10);

/** Consecutive UTC days with at least one graded submission. The current streak survives until a whole day is missed. */
export function streaks(attempts: Attempt[], now = new Date()) {
  const days = [...new Set(graded(attempts).map((row) => day(row.createdAt)))].sort();
  let longest = 0, run = 0, previous = 0;
  for (const value of days) {
    const time = Date.parse(value);
    run = time - previous === 86_400_000 ? run + 1 : 1;
    longest = Math.max(longest, run);
    previous = time;
  }
  const alive = days.length > 0 && Date.parse(day(now)) - previous <= 86_400_000;
  return { current: alive ? run : 0, longest, activeDays: days.length, timezone: "UTC" };
}

/** Per-group counts over the unique questions attempted. */
export function breakdown(attempts: Attempt[], records: any[], keyOf: (record: any) => string) {
  const bySlug = new Map(records.map((record) => [record.slug, record]));
  const { attempted, solved } = solveSummary(attempts);
  const submissions = graded(attempts);
  const groups = new Map<string, { attempted: number; solved: number; submissions: number; accepted: number }>();
  for (const slug of attempted) {
    const record = bySlug.get(slug);
    if (!record) continue;
    const key = keyOf(record);
    const group = groups.get(key) ?? { attempted: 0, solved: 0, submissions: 0, accepted: 0 };
    group.attempted++;
    if (solved.has(slug)) group.solved++;
    for (const row of submissions.filter((item) => item.slug === slug)) {
      group.submissions++;
      if (row.verdict === "ACCEPTED") group.accepted++;
    }
    groups.set(key, group);
  }
  return [...groups].map(([name, group]) => ({ name, ...group, solveRate: group.solved / group.attempted }))
    .sort((a, b) => a.name.localeCompare(b.name));
}
