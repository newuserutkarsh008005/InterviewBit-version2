/*
 * Everything a candidate may receive about questions and submissions is built here, field by field.
 * Never spread a database row or a question-file record into a response.
 */
import { positionalArgs } from "../execution/judge.js";

/** Visible only when explicitly marked so; missing metadata means hidden. */
export const isVisibleTest = (test: any) => test?.isHidden === false;

export function visibleTests(question: any) {
  return (question.testCases ?? [])
    .map((test: any, index: number) => ({ test, position: test.position ?? index + 1 }))
    .filter(({ test }: any) => isVisibleTest(test))
    .map(({ test, position }: any) => {
      let args: unknown[] | null = null;
      try { args = positionalArgs(question.signature, test.args ?? test.input); } catch { /* shown without input */ }
      return { position, category: test.category, stdin: args === null ? "" : JSON.stringify(args) };
    });
}

function list(value: unknown): unknown[] {
  if (Array.isArray(value)) return value;
  try {
    const parsed = JSON.parse(String(value ?? "[]"));
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

export function publicQuestion(question: any) {
  return {
    slug: question.slug,
    title: question.title,
    difficulty: question.difficulty,
    rating: question.rating,
    rarity: question.rarity,
    topic: question.topic && { slug: question.topic.slug ?? question.topic, name: question.topic.name ?? question.topic },
    subtopic: question.subtopic && { slug: question.subtopic.slug ?? question.subtopic, name: question.subtopic.name ?? question.subtopic },
    statement: question.statement,
    constraints: list(question.constraints),
    signature: question.signature,
    starterCode: question.starterCode
  };
}

/**
 * For a graded SUBMIT only counts and the verdict are reported: anything the program printed could contain
 * hidden inputs. A RUN only ever saw visible tests, so its output is returned.
 */
export function publicSubmission(row: any) {
  const graded = row.kind === "SUBMIT";
  const summary = row.status === "COMPLETED" ? `Passed ${row.passedTests ?? 0} of ${row.totalTests ?? 0} tests` : null;
  return {
    id: row.id,
    interviewQuestionId: row.interviewQuestionId,
    kind: row.kind,
    language: row.language,
    sourceCode: row.sourceCode,
    status: row.status,
    verdict: row.verdict,
    passedTests: row.passedTests,
    totalTests: row.totalTests,
    runtimeMs: row.runtimeMs,
    memoryKb: row.memoryKb,
    createdAt: row.createdAt,
    evaluatedAt: row.evaluatedAt,
    stdout: graded ? summary : row.stdout,
    stderr: graded ? null : row.stderr,
    compileOutput: row.verdict === "COMPILATION_ERROR"
      ? graded ? "Your code did not compile. Use Run to see the error." : row.compileOutput
      : null
  };
}

export function publicInterview(row: any, now = new Date()) {
  const configuration = (row.configuration ?? {}) as { companySlug?: string | null; pausedAt?: string | null };
  const clock = configuration.pausedAt ? new Date(configuration.pausedAt) : now;
  const running = row.status === "ACTIVE" || row.status === "PAUSED";
  return {
    id: row.id,
    status: row.status,
    mode: row.mode,
    durationSec: row.durationSec,
    remainingSec: running && row.expiresAt ? Math.max(0, Math.floor((row.expiresAt.getTime() - clock.getTime()) / 1000)) : null,
    createdAt: row.createdAt,
    startedAt: row.startedAt,
    expiresAt: row.expiresAt,
    completedAt: row.completedAt,
    abandonedAt: row.abandonedAt,
    companySlug: configuration.companySlug ?? null,
    questions: (row.questions ?? []).map((item: any) => ({
      id: item.id,
      position: item.position,
      status: item.status,
      startedAt: item.startedAt,
      finishedAt: item.finishedAt,
      attempts: item.attempts,
      timeSpentSec: item.timeSpentSec,
      finalVerdict: item.finalVerdict,
      ...(item.question && item.status !== "PENDING" && { question: { ...publicQuestion(item.question), visibleTests: visibleTests(item.question) } }),
      ...(item.submissions && { submissions: item.submissions.map(publicSubmission) })
    }))
  };
}
