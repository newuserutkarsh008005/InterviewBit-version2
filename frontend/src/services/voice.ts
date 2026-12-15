import { api, ApiError, csrfToken } from "../api.ts";
import { trackFeature } from "../telemetry/index.ts";

/* Voice Interview (/voice-interviews). Only text reaches the server: speech recognition and synthesis stay in the browser. */

export type VoiceLevel = "junior" | "mid" | "senior";
export type VoiceStage = "INTRO" | "RESUME" | "ROLE" | "CODING" | "WRAPUP";

export type VoiceConfig = {
  enabled: boolean;
  /** A natural server-made voice for the interviewer. When absent or off, the browser's own voice is used. */
  tts?: { enabled: boolean; maxCharacters: number };
  levels: VoiceLevel[];
  stages: VoiceStage[];
  limits: {
    resumeCharacters: number; jobDescriptionCharacters: number; answerCharacters: number; sourceCodeCharacters: number;
    dailySessions: number; maxTurns: number; resumePdfBytes: number; reactionMinIntervalSec: number;
  };
  consentVersion: string;
  consentText: string;
};

export type VoiceResume = { text: string; pages: number; truncated: boolean };
export type VoiceStart = { id: string; stage: VoiceStage; turn: { position: number; text: string }; speak?: boolean };
export type VoiceSpeaker = "AI" | "CANDIDATE";
export type VoiceTurn = { position: number; speaker: VoiceSpeaker; stage: VoiceStage; text: string; at?: string };
/** The coding problem, in the shape Code Studio already uses, plus its visible examples. Only present once the stage is CODING. */
export type VoiceQuestion = { slug: string; title: string; difficulty?: string; statement?: string; starterCode?: Record<string, string>; visibleTests?: unknown[]; languages?: string[] } & Record<string, unknown>;
export type VoiceSession = {
  id: string; status: "ACTIVE" | "FINISHED" | "ABANDONED"; stage: VoiceStage; targetRole: string; level: VoiceLevel; startedAt: string; finishedAt: string | null;
  turns: VoiceTurn[]; question: VoiceQuestion | null; readyToFinish: boolean; resumeChars: number;
};
export type VoiceActive = { active: boolean; session: { id: string; stage: VoiceStage; status: string; targetRole: string; startedAt: string } | null };
export type TurnReply = { turn: { position: number; text: string }; stage: VoiceStage; stageChanged: boolean; question: VoiceQuestion | null; readyToFinish: boolean; replayed?: boolean };
export type VoiceCreate = { targetRole: string; level: VoiceLevel; jobDescription?: string; resumeText: string; consent: true };

const base = "/voice-interviews";

export const voiceConfig = () => api<VoiceConfig>(`${base}/config`);

/** The PDF goes up as the raw request body. The server reads it, returns the text and keeps nothing. */
export async function uploadResume(file: Blob): Promise<VoiceResume> {
  return api<VoiceResume>(`${base}/resume`, { method: "POST", body: file, headers: { "x-csrf-token": await csrfToken(), "Content-Type": "application/pdf" } });
}

export const createVoiceInterview = async (body: VoiceCreate) => {
  const started = await api<VoiceStart>(`${base}/`, { method: "POST", headers: { "x-csrf-token": await csrfToken() }, body: JSON.stringify(body) });
  trackFeature("voice_started");
  return started;
};

/** Tells the interviewer about the candidate's code. The reply is a spoken reaction, or null when the interviewer stays quiet. */
export const sendCodeEvent = async (id: string, event: "edit" | "run" | "stuck", language: string, sourceCode: string) =>
  api<{ reaction: string | null }>(`${base}/${encodeURIComponent(id)}/code-events`, { method: "POST", headers: { "x-csrf-token": await csrfToken() }, body: JSON.stringify({ event, language, sourceCode }) });

export const getVoiceReport = (id: string) => api<{ report: Record<string, unknown> }>(`${base}/${encodeURIComponent(id)}/report`);
export const activeVoiceInterview = () => api<VoiceActive>(`${base}/active`);
export const getVoiceInterview = (id: string) => api<VoiceSession>(`${base}/${encodeURIComponent(id)}`);

/** One spoken or typed answer. The same `clientTurnId` sent again returns the first answer's reply instead of adding a second turn. */
export const sendVoiceTurn = async (id: string, clientTurnId: string, text: string) =>
  api<TurnReply>(`${base}/${encodeURIComponent(id)}/turns`, { method: "POST", headers: { "x-csrf-token": await csrfToken() }, body: JSON.stringify({ clientTurnId, text }) });

/**
 * The same answer as `sendVoiceTurn`, but the reply is handed over sentence by sentence as the interviewer writes it, so it can be
 * spoken straight away. Resolves with the same result. A server or browser that cannot stream falls back to the plain call.
 */
export async function streamVoiceTurn(id: string, clientTurnId: string, text: string, onSentence: (sentence: string) => void): Promise<TurnReply> {
  const plain = async () => { const reply = await sendVoiceTurn(id, clientTurnId, text); onSentence(reply.turn.text); return reply; };
  let response: Response;
  try {
    response = await fetch(`/api/v1${base}/${encodeURIComponent(id)}/turns/stream`, {
      method: "POST", credentials: "include",
      headers: { "Content-Type": "application/json", "x-csrf-token": await csrfToken() }, body: JSON.stringify({ clientTurnId, text })
    });
  } catch { return plain(); }
  // The session expired or this server has no streaming: the plain call renews the session and works everywhere.
  if (response.status === 401 || response.status === 404 || response.status === 405) return plain();
  if (!response.ok || !response.body) {
    const body = await response.json().catch(() => null);
    throw new ApiError(body?.error?.message || `Request failed (${response.status})`, response.status, body?.error?.code);
  }
  const reader = response.body.getReader();
  const decoder = new TextDecoder();
  let buffer = "";
  let result: TurnReply | null = null;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    buffer += decoder.decode(value, { stream: true });
    let end: number;
    while ((end = buffer.indexOf("\n\n")) >= 0) {
      const line = buffer.slice(0, end).trim();
      buffer = buffer.slice(end + 2);
      if (!line.startsWith("data:")) continue;
      let event: { type?: string; text?: string; data?: TurnReply; code?: string; message?: string };
      try { event = JSON.parse(line.slice(5)); } catch { continue; }
      if (event.type === "sentence" && event.text) onSentence(event.text);
      else if (event.type === "done" && event.data) result = event.data;
      else if (event.type === "error") throw new ApiError(event.message || "The interviewer did not answer.", 502, event.code);
    }
  }
  // The connection ended without the final event: the server may still have finished, and the same id returns that reply.
  if (!result) throw new Error("The connection dropped.");
  return result;
}

/** Ends the interview and returns the report; the server deletes the resume text at the same moment. */
export const finishVoiceInterview = async (id: string) => {
  const done = await api<{ report: Record<string, unknown> }>(`${base}/${encodeURIComponent(id)}/finish`, { method: "POST", headers: { "x-csrf-token": await csrfToken() } });
  trackFeature("voice_finished");
  return done;
};

/** Deletes the interview and clears its resume text on the server. */
export const deleteVoiceInterview = async (id: string) =>
  api<{ deleted: true }>(`${base}/${encodeURIComponent(id)}`, { method: "DELETE", headers: { "x-csrf-token": await csrfToken() } });

const MESSAGES: Record<string, string> = {
  AI_DISABLED: "Voice interviews are turned off on this server.",
  VOICE_LIMIT: "You have used today's voice interviews. Try again tomorrow.",
  VOICE_TURN_LIMIT: "This interview has reached its turn limit. Finish it now.",
  NOT_A_PDF: "That file is not a PDF.",
  PDF_TOO_LARGE: "That PDF is too large.",
  PDF_NO_TEXT: "No text could be read from that PDF. It may be a scan: paste the text instead.",
  PDF_UNREADABLE: "That PDF could not be read. Paste the text instead.",
  AI_PROVIDER_FAILURE: "The interviewer did not answer. Your answer was not lost; try again.",
  VOICE_SESSION_ACTIVE: "You already have an interview in progress.",
  VOICE_TURN_IN_PROGRESS: "The interviewer is still working on your last answer.",
  VOICE_SESSION_CLOSED: "This interview has ended.",
  VOICE_SESSION_NOT_FOUND: "That interview no longer exists.",
  VOICE_NOT_CODING: "The coding step has not started yet.",
  VOICE_REPORT_IN_PROGRESS: "The report is being prepared. Try again in a moment.",
  VOICE_REPORT_NOT_READY: "The interview is still in progress.",
  RESUME_TOO_LONG: "The resume is longer than the server allows.",
  NO_QUESTIONS_AVAILABLE: "No coding questions are available right now."
};

/** Plain words for a failed voice call. Falls back to the server's own message. */
export function voiceError(error: unknown): string {
  if (error instanceof ApiError) {
    if (error.code && MESSAGES[error.code]) return MESSAGES[error.code]!;
    if (error.status === 404) return "This server has no voice interview feature yet.";
    if (error.status === 429) return "Too many requests. Wait a moment and try again.";
    return error.message;
  }
  return (error as Error)?.message || "The request failed.";
}

/** The interviewer's line as audio. Only the interviewer's own words are sent; the candidate's audio never leaves the browser. */
export async function speakLine(id: string, text: string, signal?: AbortSignal): Promise<Blob> {
  const response = await fetch(`/api/v1${base}/${encodeURIComponent(id)}/speak`, {
    method: "POST", credentials: "include", signal,
    headers: { "Content-Type": "application/json", "x-csrf-token": await csrfToken() }, body: JSON.stringify({ text: text.slice(0, 500) })
  });
  if (!response.ok) throw new Error(`speech ${response.status}`);
  return response.blob();
}
