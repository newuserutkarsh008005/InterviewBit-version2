import { z } from "zod";
import { LEVELS } from "./stages.js";

export const CONSENT_VERSION = "voice-consent-v1";
export const CONSENT_TEXT = "Your resume text, job description and answers, and your code during the coding stage, are sent to the AI provider for this interview only. "
  + "Your browser's own speech service may process your voice; we do not receive or store audio. The resume text is deleted when the interview ends.";

export const REPORT_VERSION = "voice-report-v1";
/** Every score is a whole number from 1 (weak) to 5 (strong), or null when there was not enough evidence to judge it. */
export const SCORE_NAMES = ["communication", "technicalKnowledge", "problemSolving", "coding"] as const;

export const limits = { answerCharacters: 2000, jobDescriptionCharacters: 8000, targetRoleCharacters: 120, sourceCodeCharacters: 20000 };

export const createBody = z.object({
  targetRole: z.string().trim().min(2).max(limits.targetRoleCharacters),
  level: z.enum(LEVELS),
  jobDescription: z.string().max(limits.jobDescriptionCharacters).optional(),
  resumeText: z.string().trim().min(50, "The resume is too short to interview from"),
  consent: z.literal(true)
});

export const turnBody = z.object({
  clientTurnId: z.string().trim().min(8).max(100),
  text: z.string().trim().min(1).max(limits.answerCharacters)
});

export const codeEventBody = z.object({
  event: z.enum(["edit", "run", "stuck"]),
  language: z.enum(["python", "javascript", "cpp", "java", "c"]),
  sourceCode: z.string().max(limits.sourceCodeCharacters)
});

/** What the interviewer model must return for a spoken turn. */
export const modelTurn = z.object({
  say: z.string().trim().min(1).max(900),
  moveOn: z.boolean().default(false),
  note: z.string().max(400).optional().default("")
});

export const modelNudge = z.object({ say: z.string().max(600).default(""), note: z.string().max(400).optional().default("") });

const score = z.number().int().min(1).max(5).nullable();
const list = z.array(z.string().max(500)).max(10);
export const modelReport = z.object({
  summary: z.string().min(1).max(1500),
  scores: z.object({ communication: score, technicalKnowledge: score, problemSolving: score, coding: score }),
  assessments: z.object({ communication: z.string().max(800), technicalReasoning: z.string().max(800) }),
  strengths: list, concerns: list, resumeObservations: list,
  evidenceQuality: z.object({ level: z.enum(["SUFFICIENT", "LIMITED", "INSUFFICIENT"]), notes: list })
});
export type ModelReport = z.infer<typeof modelReport>;
