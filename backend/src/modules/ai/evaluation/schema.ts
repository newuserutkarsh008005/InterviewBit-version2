import { z } from "zod";

export const INTERVIEW_EVALUATION_VERSION = "ai-interview-v1.0";
export const PRACTICE_EVALUATION_VERSION = "ai-practice-v1.0";
export const PROMPT_VERSION = "ai-prompt-v1.0";

const text = (max: number) => z.string().trim().min(1).max(max);
const list = (max: number, items = 8) => z.array(text(max)).max(items);
const complexity = z.object({ time: text(200), space: text(200), matchesExpected: z.enum(["YES", "NO", "UNCLEAR"]) }).strict();

/** Fixed wording attached by the server to any behavioural interpretation, whatever the model wrote. */
export const BEHAVIOUR_CAVEAT = "These are browser signals reported by the candidate's own client. They can be incomplete or wrong, and they are not proof of misconduct.";

/**
 * The structured result the model must return (blueprint section 10.3). Strict: unknown keys are refused, every string is bounded, and there
 * is deliberately no field for a verdict, a test result, a rating or an accusation, so the model has nowhere to put one.
 */
export const interviewResult = z.object({
  overallAssessment: text(2000),
  evidenceQuality: z.object({ level: z.enum(["SUFFICIENT", "LIMITED", "INSUFFICIENT"]), notes: list(300, 5) }).strict(),
  questionAnalysis: z.array(z.object({
    position: z.number().int().min(1).max(50),
    observedFacts: list(300, 6),
    interpretation: list(300, 6),
    approach: text(800),
    algorithmicReasoning: text(800),
    codeQuality: text(800),
    complexity,
    debuggingAndRecovery: text(800),
    optimizationRecommendations: list(300, 5)
  }).strict()).max(30),
  strengths: list(300),
  weaknesses: list(300),
  problemSolvingApproach: text(1200),
  algorithmicReasoning: text(1200),
  codeQuality: text(1200),
  complexityAnalysis: text(1200),
  optimizationRecommendations: list(300),
  debuggingAndRecovery: text(1200),
  behaviouralAnalysis: z.object({ observedFacts: list(300, 6), interpretation: list(300, 6) }).strict().nullable(),
  improvementRoadmap: z.array(z.object({ priority: z.number().int().min(1).max(10), focus: text(200), action: text(500) }).strict()).max(8),
  interviewerObservations: list(400, 6)
}).strict();
export type InterviewResult = z.infer<typeof interviewResult>;

export const practiceResult = z.object({
  summary: text(1200),
  observedFacts: list(300, 6),
  strengths: list(300, 5),
  issues: list(300, 6),
  complexity,
  optimizationRecommendations: list(300, 5),
  nextStep: text(500),
  evidenceQuality: z.enum(["SUFFICIENT", "LIMITED", "INSUFFICIENT"])
}).strict();
export type PracticeResult = z.infer<typeof practiceResult>;

/** The model sometimes wraps JSON in a fence; take the object, nothing else, and let the schema decide whether it is acceptable. */
export function parseModelJson(raw: string): unknown {
  const trimmed = raw.trim().replace(/^```(?:json)?\s*/i, "").replace(/\s*```$/, "");
  try { return JSON.parse(trimmed); } catch { return undefined; }
}
