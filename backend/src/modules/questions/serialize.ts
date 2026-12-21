/*
 * Everything a candidate may receive about questions and submissions is built here, field by field.
 * Never spread a database row or a question-file record into a response.
 */
import { positionalArgs } from "../execution/judge.js";
import { generatedStarters, typedParameters } from "./starters.js";

/** Visible only when explicitly marked so; missing metadata means hidden. */
export const isVisibleTest = (test: any) => test?.isHidden === false;

/** Parameter names from the stored signature ("values, k" or a list). Empty when the signature does not name them. */
export function parameterNames(signature: any): string[] {
  // Two stored shapes: `parameters` as a name list ("values, k"), and `params` as [{ name, type }].
  const raw = signature?.params ?? signature?.parameters;
  const names = Array.isArray(raw) ? raw.map((item) => String(item?.name ?? item)) : typeof raw === "string" ? raw.split(",") : [];
  return names.map((name) => name.trim()).filter(Boolean);
}

/**
 * What the stored signature says about input and output, in words. Types are not stored (only parameter names and the return type),
 * so none are invented: the text names the parameters in order and says each one is a JSON value.
 */
export function inputFormat(signature: any, tests: any[] = []): string | null {
  const names = parameterNames(signature);
  if (!names.length) return null;
  const typed = typedParameters(signature, tests);
  const listed = typed ? typed.map((p) => `${p.name} (${p.type})`) : names;
  const trees = [signature?.returns, ...(typed ?? []).map((p) => p.type)].includes("TreeNode") ? " A TreeNode is written level by level, with null for a missing child." : "";
  const returns = signature?.returns ? ` The function returns ${signature.returns}.` : "";
  return `The function takes ${names.length} parameter${names.length === 1 ? "" : "s"}, in this order: ${listed.join(", ")}. Each sample gives them as JSON values.${returns}${trees}`;
}

/**
 * The first test a graded practice submission failed, hidden or not, so the candidate can debug it. Only that one test is ever returned.
 * Null when everything passed, or when the program failed as a whole (compile error, time limit) and no single test is to blame.
 */
export function failedTest(question: any, tests: any[], outcomes: Array<{ position: number; verdict: string; actual?: unknown; error?: string }>) {
  const outcome = outcomes.find((item) => item.verdict !== "Accepted");
  if (!outcome || (outcome.actual === undefined && !outcome.error)) return null;
  const test = tests.find((item) => item.position === outcome.position);
  if (!test) return null;
  const args = positionalArgs(question.signature, test.args ?? test.input);
  const names = parameterNames(question.signature);
  return {
    position: outcome.position, verdict: outcome.verdict,
    input: names.length === args.length ? Object.fromEntries(names.map((name, i) => [name, args[i]])) : args,
    expected: test.expected ?? test.expectedOutput ?? null,
    ...(outcome.actual !== undefined && { actual: outcome.actual }),
    ...(outcome.error && { error: outcome.error })
  };
}

export function visibleTests(question: any) {
  return (question.testCases ?? [])
    .map((test: any, index: number) => ({ test, position: test.position ?? index + 1 }))
    .filter(({ test }: any) => isVisibleTest(test))
    .map(({ test, position }: any) => {
      let args: unknown[] | null = null;
      try { args = positionalArgs(question.signature, test.args ?? test.input); } catch { /* shown without input */ }
      const names = parameterNames(question.signature);
      // A visible test is one the author marked visible, so its input and expected output may be shown. Hidden tests never reach here.
      return {
        position, category: test.category, stdin: args === null ? "" : JSON.stringify(args),
        input: args !== null && names.length === args.length ? Object.fromEntries(names.map((name, i) => [name, args![i]])) : null,
        expected: test.expected ?? test.expectedOutput ?? null
      };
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

/** The first stored solution video, only if it is a plain YouTube watch link. Practice only: publicQuestion, used by interviews and contests, omits it. */
export function videoSolution(question: any) {
  const video = question.resources?.solutionVideos?.[0];
  if (!/^https:\/\/www\.youtube\.com\/watch\?v=[\w-]{11}$/.test(video?.url ?? "")) return null;
  return { url: video.url, title: String(video.title ?? question.title), creator: String(video.creator ?? ""), language: video.language ?? null };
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
    parameters: parameterNames(question.signature),
    returns: question.signature?.returns ?? null,
    inputFormat: inputFormat(question.signature, question.testCases ?? []),
    // Stored starters win; C, C++ and Java are generated from the typed signature only where a type is known.
    starterCode: { ...(question.starterCode ?? {}), ...Object.fromEntries(Object.entries(generatedStarters(question)).filter(([language]) => !(language in (question.starterCode ?? {})))) },
    generatedStarters: Object.keys(generatedStarters(question)).filter((language) => !(language in (question.starterCode ?? {})))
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
  const configuration = (row.configuration ?? {}) as {
    companySlug?: string | null; pausedAt?: string | null;
    timeout?: { state?: string; outcome?: string | null; submissionId?: string | null };
    interruptions?: Array<{ at: string; kind: string; grantedSec: number }>;
  };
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
    // After the timer ran out: whether the last saved snapshot has been judged yet, and what became of it.
    ...(configuration.timeout && { timeout: { state: configuration.timeout.state ?? null, outcome: configuration.timeout.outcome ?? null, submissionId: configuration.timeout.submissionId ?? null } }),
    // Stress only: time given back for failures of the execution platform (interruption-v1.1: at most 60 s each, 120 s in all).
    ...(row.mode === "STRESS" && {
      // Whether the focus-monitoring disclosure was acknowledged (required before start). The text is served by GET /stress/config.
      monitoring: {
        required: true, disclosureVersion: (configuration as any).monitoring?.disclosureVersion ?? null,
        acknowledged: Boolean((configuration as any).monitoring), acknowledgedAt: (configuration as any).monitoring?.acknowledgedAt ?? null
      },
      extensions: {
        policy: "interruption-v1.1", perInterruptionMaxSec: 60, perSessionMaxSec: 120,
        grantedSec: (configuration.interruptions ?? []).reduce((sum, event) => sum + event.grantedSec, 0),
        events: (configuration.interruptions ?? []).map(({ at, kind, grantedSec }) => ({ at, kind, grantedSec }))
      }
    }),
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
