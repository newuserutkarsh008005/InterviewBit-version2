import type { VoiceStage, VoiceTurn } from "../../services/voice.ts";

/*
 * The Voice Interview report, as the server returns it. Nothing here scores or judges: scores, strengths and concerns come from the
 * server and are shown as given. This only checks the shape, so one missing field cannot break the page, and prepares text for display.
 */

export const SCORE_KEYS = ["communication", "technicalKnowledge", "problemSolving", "coding", "overall"] as const;
export type ScoreKey = (typeof SCORE_KEYS)[number];
export const SCORE_LABEL: Record<ScoreKey, string> = { communication: "Communication", technicalKnowledge: "Technical knowledge", problemSolving: "Problem solving", coding: "Coding", overall: "Overall" };
export const SCORE_NOTE: Record<ScoreKey, string> = {
  communication: "How clearly you explained your thinking.", technicalKnowledge: "How well you knew the concepts you were asked about.",
  problemSolving: "How you approached problems.", coding: "How your code worked when it was run. Shown only if you wrote code.",
  overall: "The plain average of the scores that have enough evidence."
};

export type Attempt = { kind: string; language: string; verdict: string | null; passedTests: number | null; totalTests: number | null; at?: string };
export type ViewReport = {
  status: "COMPLETED" | "PARTIAL";
  summary: string;
  /** 1 (weak) to 5 (strong), or null when there was not enough evidence. */
  scores: Record<ScoreKey, number | null>;
  assessments: { label: string; text: string }[];
  strengths: string[]; concerns: string[]; resumeObservations: string[];
  evidence: { level: "SUFFICIENT" | "LIMITED" | "INSUFFICIENT"; notes: string[] };
  coding: { question: { title: string; difficulty?: string; slug?: string } | null; attempts: Attempt[] };
  candidateTurns: number;
  transcript: VoiceTurn[];
};

const text = (v: unknown, max = 5000) => (typeof v === "string" ? v.trim().slice(0, max) : "");
const list = (v: unknown) => (Array.isArray(v) ? v.map((x) => text(x, 600)).filter(Boolean).slice(0, 20) : []);
const score = (v: unknown) => (typeof v === "number" && Number.isFinite(v) ? Math.min(5, Math.max(1, v)) : null);
const int = (v: unknown) => (typeof v === "number" && Number.isFinite(v) ? v : null);

/** A server report in, a safe one out. Missing or malformed parts become empty, never an error. */
export function parseReport(raw: unknown): ViewReport {
  const r = (raw && typeof raw === "object" ? raw : {}) as Record<string, any>;
  const s = (r.scores && typeof r.scores === "object" ? r.scores : {}) as Record<string, unknown>;
  const a = (r.assessments && typeof r.assessments === "object" ? r.assessments : {}) as Record<string, unknown>;
  const e = (r.evidenceQuality && typeof r.evidenceQuality === "object" ? r.evidenceQuality : {}) as Record<string, unknown>;
  const c = (r.codingResults && typeof r.codingResults === "object" ? r.codingResults : {}) as Record<string, any>;
  const q = c.question && typeof c.question === "object" ? c.question : null;
  return {
    status: r.status === "COMPLETED" ? "COMPLETED" : "PARTIAL",
    summary: text(r.summary, 3000),
    scores: Object.fromEntries(SCORE_KEYS.map((k) => [k, score(s[k])])) as Record<ScoreKey, number | null>,
    assessments: [["Communication", text(a.communication)], ["Technical reasoning", text(a.technicalReasoning)]].filter(([, t]) => t).map(([label, t]) => ({ label: label!, text: t! })),
    strengths: list(r.strengths), concerns: list(r.concerns), resumeObservations: list(r.resumeObservations),
    evidence: { level: e.level === "SUFFICIENT" || e.level === "INSUFFICIENT" ? e.level : "LIMITED", notes: list(e.notes) },
    coding: {
      question: q && (q.title || q.slug) ? { title: text(q.title) || text(q.slug), ...(q.difficulty && { difficulty: text(q.difficulty) }), ...(q.slug && { slug: text(q.slug) }) } : null,
      attempts: (Array.isArray(c.attempts) ? c.attempts : []).map((x: any) => ({ kind: text(x?.kind), language: text(x?.language).toLowerCase(), verdict: text(x?.verdict) || null, passedTests: int(x?.passedTests), totalTests: int(x?.totalTests), ...(x?.at && { at: String(x.at) }) }))
    },
    candidateTurns: int(r.candidateTurns) ?? 0,
    transcript: (Array.isArray(r.transcript) ? r.transcript : []).filter((t: any) => t && typeof t.text === "string").map((t: any) => ({ position: int(t.position) ?? 0, speaker: t.speaker === "AI" ? "AI" : "CANDIDATE", stage: t.stage as VoiceStage, text: t.text, ...(t.at && { at: String(t.at) }) }))
  };
}

export const scoreWord = (n: number | null) => (n === null ? "Not enough evidence" : n >= 4.5 ? "Strong" : n >= 3.5 ? "Good" : n >= 2.5 ? "Fair" : n >= 1.5 ? "Weak" : "Very weak");
export const scoreText = (n: number | null) => (n === null ? "No score" : `${Number.isInteger(n) ? n : n.toFixed(1)} of 5`);

/** The facts about the coding, counted from the recorded attempts. No score is made up here. */
export function codingFacts(attempts: Attempt[]) {
  const runs = attempts.filter((x) => x.kind === "RUN").length;
  const submissions = attempts.filter((x) => x.kind === "SUBMIT");
  const last = attempts.at(-1) ?? null;
  const best = [...attempts].filter((x) => x.totalTests).sort((x, y) => (y.passedTests ?? 0) / y.totalTests! - (x.passedTests ?? 0) / x.totalTests!)[0] ?? null;
  return { total: attempts.length, runs, submissions: submissions.length, accepted: submissions.some((x) => x.verdict === "ACCEPTED"), last, best };
}
export const verdictWords = (v: string | null) => (v ?? "no verdict").toLowerCase().replaceAll("_", " ");

export type Piece = { text: string; match: boolean };
/** Splits text around every case-insensitive match of the query, for highlighting. An empty query is one plain piece. */
export function highlight(textValue: string, query: string): Piece[] {
  const q = query.trim();
  if (!q) return [{ text: textValue, match: false }];
  const out: Piece[] = [];
  const lower = textValue.toLowerCase(), needle = q.toLowerCase();
  let at = 0;
  for (let i = lower.indexOf(needle); i !== -1; i = lower.indexOf(needle, at)) {
    if (i > at) out.push({ text: textValue.slice(at, i), match: false });
    out.push({ text: textValue.slice(i, i + needle.length), match: true });
    at = i + needle.length;
  }
  if (at < textValue.length) out.push({ text: textValue.slice(at), match: false });
  return out;
}

/** The turns that contain the query, or all of them when it is empty, with how many matches there are in total. */
export function searchTranscript(turns: VoiceTurn[], query: string) {
  const q = query.trim().toLowerCase();
  if (!q) return { turns, matches: 0 };
  const hits = turns.filter((t) => t.text.toLowerCase().includes(q));
  return { turns: hits, matches: hits.reduce((n, t) => n + t.text.toLowerCase().split(q).length - 1, 0) };
}
