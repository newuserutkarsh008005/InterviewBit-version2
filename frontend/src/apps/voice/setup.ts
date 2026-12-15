import type { VoiceConfig, VoiceCreate, VoiceLevel } from "../../services/voice.ts";

/* The rules of the Voice Interview setup form, kept out of the component so they can be tested. */

export const MIN_RESUME_CHARACTERS = 50;
export const ROLE_LIMITS = { min: 2, max: 120 };

export type SetupForm = { targetRole: string; level: VoiceLevel | ""; resumeText: string; jobDescription: string; consent: boolean };
export const EMPTY_FORM: SetupForm = { targetRole: "", level: "", resumeText: "", jobDescription: "", consent: false };

/** Everything that stops the interview from starting, in the order the form shows it. Empty means it can start. */
export function setupProblems(form: SetupForm, config: VoiceConfig): string[] {
  const out: string[] = [];
  const role = form.targetRole.trim().length;
  if (role < ROLE_LIMITS.min) out.push("Enter the role you are interviewing for.");
  else if (role > ROLE_LIMITS.max) out.push(`The role can be at most ${ROLE_LIMITS.max} characters.`);
  if (!form.level || !config.levels.includes(form.level)) out.push("Choose your experience level.");
  const resume = form.resumeText.trim().length;
  if (resume < MIN_RESUME_CHARACTERS) out.push(`Add your resume: at least ${MIN_RESUME_CHARACTERS} characters of text, uploaded or pasted.`);
  else if (resume > config.limits.resumeCharacters) out.push(`The resume is ${resume - config.limits.resumeCharacters} characters over the ${config.limits.resumeCharacters.toLocaleString()} limit.`);
  if (form.jobDescription.length > config.limits.jobDescriptionCharacters) out.push(`The job description is over the ${config.limits.jobDescriptionCharacters.toLocaleString()} character limit.`);
  if (!form.consent) out.push("Agree to send your text to the AI provider.");
  return out;
}

/** The request body. Only call this when `setupProblems` is empty. */
export function toRequest(form: SetupForm): VoiceCreate {
  const job = form.jobDescription.trim();
  return { targetRole: form.targetRole.trim(), level: form.level as VoiceLevel, resumeText: form.resumeText.trim(), ...(job && { jobDescription: job }), consent: true };
}

/** A quick check before uploading, so an obvious mistake does not cost a round trip. The server checks again. */
export function pdfProblem(file: { name: string; type: string; size: number }, maxBytes: number): string | null {
  if (file.size === 0) return "That file is empty.";
  if (file.type !== "application/pdf" && !/\.pdf$/i.test(file.name)) return "Choose a PDF file.";
  if (file.size > maxBytes) return `That PDF is larger than ${(maxBytes / 1048576).toFixed(maxBytes % 1048576 === 0 ? 0 : 1)} MB.`;
  return null;
}

export type SpeechSupport = { recognition: boolean; synthesis: boolean; mode: "voice" | "listen-only" | "typing" };
type SpeechHost = { SpeechRecognition?: unknown; webkitSpeechRecognition?: unknown; speechSynthesis?: unknown };

/**
 * What this browser can do. Chrome, Edge and Safari can both listen and speak; Firefox cannot listen, so the candidate types.
 * Typing always works, so none of this blocks the interview.
 */
export function detectSpeech(host: SpeechHost): SpeechSupport {
  const recognition = !!(host.SpeechRecognition || host.webkitSpeechRecognition);
  const synthesis = !!host.speechSynthesis;
  return { recognition, synthesis, mode: recognition && synthesis ? "voice" : recognition ? "listen-only" : "typing" };
}

export type MicState = "granted" | "prompt" | "denied" | "unknown" | "unavailable";

/** Reads the permission without asking for it. Browsers that do not expose it report "unknown". */
export async function readMicPermission(nav: { permissions?: { query: (d: never) => Promise<{ state: string }> }; mediaDevices?: unknown }): Promise<MicState> {
  if (!nav.mediaDevices) return "unavailable";
  try {
    const status = await nav.permissions?.query({ name: "microphone" } as never);
    return status && (status.state === "granted" || status.state === "prompt" || status.state === "denied") ? status.state : "unknown";
  } catch { return "unknown"; }
}

export const MIC_TEXT: Record<MicState, string> = {
  granted: "Microphone allowed",
  prompt: "Microphone not asked for yet",
  denied: "Microphone blocked: allow it in the browser's site settings, or type your answers",
  unknown: "Microphone status unknown: the browser will ask when you start talking",
  unavailable: "No microphone available: you can type your answers"
};
