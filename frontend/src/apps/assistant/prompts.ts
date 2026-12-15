/*
 * What the AI pair programmer sends. The server exposes two calls (/ai/explain with a `kind`, a `question` and a
 * `context`, and /ai/review), so everything the assistant asks for is expressed through those fields. Hint levels are
 * requested in words: the server does not enforce them, which the panel says.
 */
import type { ExplainKind } from "../../services/intelligence.ts";

export const CONTEXT_LIMIT = 10_000;
export const QUESTION_LIMIT = 5_000;
export const STATEMENT_LIMIT = 5_000;

export type Scope = "selection" | "file" | "problem";
export type Problem = { title: string; statement: string; constraints?: string[] } | null;
export type RunSummary = { verdict?: string | null; status?: string | null; passedTests?: number | null; totalTests?: number | null; stdout?: string | null; stderr?: string | null; exception?: string | null; compileOutput?: string | null } | null;

const clip = (text: string, max: number) => (text.length <= max ? text : `${text.slice(0, max)}\n… (${text.length - max} more characters left out)`);

/** The last run, as plain facts: verdict, counts and the program's own error text. Never test data. */
export function describeRun(run: RunSummary): string {
  if (!run) return "";
  const verdict = (run.verdict ?? run.status ?? "").toString();
  const counts = typeof run.totalTests === "number" ? `, ${run.passedTests ?? 0} of ${run.totalTests} tests passed` : "";
  const error = [run.compileOutput, run.exception, run.stderr].filter(Boolean).join("\n");
  return [`Last run: ${verdict || "no verdict"}${counts}`, error ? `Error output:\n${clip(error, 1500)}` : ""].filter(Boolean).join("\n");
}

export function numbered(code: string, from = 1) {
  return code.split("\n").map((line, i) => `${String(from + i).padStart(3)} | ${line}`).join("\n");
}

/** Assembles `context`: the problem, the code in scope and the last run, kept inside the server's 10,000 character limit. */
export function buildContext(input: { problem: Problem; code: string; language: string; selection: { text: string; startLine: number; endLine: number } | null; scope: Scope; run: RunSummary; earlier?: string }): string {
  const head: string[] = [];
  if (input.problem) head.push(`Problem: ${input.problem.title}\n${clip(input.problem.statement, 1800)}${input.problem.constraints?.length ? `\nConstraints: ${input.problem.constraints.join("; ")}` : ""}`);
  const run = describeRun(input.run);
  const tail = [input.earlier ? `Hints already given:\n${clip(input.earlier, 1200)}` : "", run].filter(Boolean).join("\n\n");
  const fixed = [...head, tail].filter(Boolean).join("\n\n");
  let body = "";
  if (input.scope === "selection" && input.selection) body = `Selected code (lines ${input.selection.startLine}-${input.selection.endLine} of the ${input.language} file):\n${numbered(input.selection.text, input.selection.startLine)}`;
  else if (input.scope !== "problem" && input.code.trim()) body = `${input.language} code:\n${numbered(input.code)}`;
  const room = Math.max(0, CONTEXT_LIMIT - fixed.length - 40);
  return [fixed, clip(body, room)].filter(Boolean).join("\n\n").slice(0, CONTEXT_LIMIT);
}

export type Mode = "explain" | "debug" | "complexity" | "optimize" | "ask";

/** Debug picks the server's feedback kind from what the last run reported. */
export function debugKind(run: RunSummary): ExplainKind {
  if (run?.compileOutput) return "compiler";
  const verdict = (run?.verdict ?? run?.status ?? "").toString().toUpperCase();
  if (verdict.includes("COMPIL")) return "compiler";
  if (verdict.includes("WRONG")) return "wrong-answer";
  return "runtime";
}
export const isFailure = (run: RunSummary) => !!run && !/^ACCEPTED$/i.test((run.verdict ?? run.status ?? "").toString()) && !!(run.verdict ?? run.status);

const TASKS: Record<Exclude<Mode, "ask" | "optimize">, string> = {
  explain: "Explain what the code in scope does and why, step by step, for someone preparing for coding interviews. Do not rewrite it.",
  debug: "Find why the code fails, using the last run. Point to the line or the idea that is wrong and explain it. Do not paste a full corrected program.",
  complexity: "State the time and space complexity of the code in scope in Big-O terms, and show the reasoning that produces each figure. Say which input size drives it.",
};
export const taskFor = (mode: keyof typeof TASKS) => TASKS[mode];

/* Progressive hints: each level reveals more, and none of the first three contains code. */
export const HINT_LEVELS = [
  { level: 1, label: "Nudge", ask: "Give hint 1 of 3: one or two sentences that point at what to notice in the problem. Do not name the algorithm, do not give code, do not give the answer." },
  { level: 2, label: "Approach", ask: "Give hint 2 of 3: name the data structure or technique to use and why it fits, in a short paragraph. Do not give code or a full step list." },
  { level: 3, label: "Walkthrough", ask: "Give hint 3 of 3: a numbered plain-language plan of the steps, with the complexity it reaches. Do not write code." },
  { level: 4, label: "Worked solution", ask: "Show a complete, commented worked solution in the language of the user's code (Python if there is none), then explain its complexity." },
] as const;
export const SOLUTION_LEVEL = 4;

export function hintAsk(level: number) {
  const entry = HINT_LEVELS.find((h) => h.level === level);
  if (!entry) throw new Error(`No hint level ${level}`);
  return entry.ask;
}
/** The next level a user may request: levels unlock one at a time, and the worked solution needs a confirmation. */
export const nextHintLevel = (given: number[]) => Math.min(SOLUTION_LEVEL, (given.length ? Math.max(...given) : 0) + 1);

export const scopeLabel = (scope: Scope, selection: { startLine: number; endLine: number } | null) =>
  scope === "selection" ? (selection ? `Selected code, lines ${selection.startLine}-${selection.endLine}` : "Selected code (nothing selected)") : scope === "file" ? "Whole file" : "Problem only";

/** The effective scope: a selection is used when there is one, otherwise the file. */
export const effectiveScope = (wanted: Scope, selection: unknown): Scope => (wanted === "selection" && !selection ? "file" : wanted);

/* Replies are plain text with optional ``` fences. They are shown as text, never as HTML. */
export type Piece = { kind: "text" | "code"; text: string; lang?: string };
export function splitFences(text: string): Piece[] {
  const out: Piece[] = [];
  const re = /```([\w+#-]*)\n?([\s\S]*?)(```|$)/g;
  let last = 0, m: RegExpExecArray | null;
  while ((m = re.exec(text))) {
    if (m.index > last) out.push({ kind: "text", text: text.slice(last, m.index) });
    out.push({ kind: "code", text: m[2]!.replace(/\n$/, ""), lang: m[1] || undefined });
    last = m.index + m[0].length;
    if (m[0].length === 0) re.lastIndex++;
  }
  if (last < text.length) out.push({ kind: "text", text: text.slice(last) });
  return out.filter((p) => p.text.trim() !== "" || p.kind === "code");
}

export const REVIEW_LANGUAGES = ["c", "cpp", "java", "python", "javascript"] as const;
