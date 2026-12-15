import { ApiError } from "../../api.ts";
import type { TurnReply, VoiceQuestion, VoiceSession, VoiceStage, VoiceTurn } from "../../services/voice.ts";

/*
 * The state of one live interview room, as plain functions. The server decides the stage and when the interview may finish;
 * nothing here scores or advances anything.
 */

export const STAGE_ORDER: VoiceStage[] = ["INTRO", "RESUME", "ROLE", "CODING", "WRAPUP"];
export const STAGE_LABEL: Record<VoiceStage, string> = { INTRO: "Intro", RESUME: "Resume", ROLE: "Role", CODING: "Coding", WRAPUP: "Wrap-up" };

export type Room = {
  turns: VoiceTurn[];
  stage: VoiceStage;
  question: VoiceQuestion | null;
  readyToFinish: boolean;
  /** An answer sent and not yet replied to. While it exists no other answer can be sent, and a retry reuses its id. */
  pending: { clientTurnId: string; text: string } | null;
  /** A reply that arrived and has not been spoken yet. */
  unspoken: string | null;
  /** The stage changed with the last reply, shown once. */
  moved: VoiceStage | null;
};

export type RoomAction =
  | { type: "send"; clientTurnId: string; text: string }
  | { type: "reply"; reply: TurnReply; spoken?: boolean }
  | { type: "failed" }
  | { type: "reaction"; text: string }
  | { type: "spoken" }
  | { type: "seen-move" }
  | { type: "restore"; session: VoiceSession };

export const newTurnId = () => (globalThis.crypto?.randomUUID ? globalThis.crypto.randomUUID() : `t-${Date.now()}-${Math.random().toString(16).slice(2)}`);

export function roomFrom(session: Pick<VoiceSession, "turns" | "stage" | "question" | "readyToFinish">): Room {
  return { turns: session.turns, stage: session.stage, question: session.question, readyToFinish: session.readyToFinish, pending: null, unspoken: null, moved: null };
}

export function roomReducer(room: Room, action: RoomAction): Room {
  switch (action.type) {
    case "send": {
      // One answer at a time, and an answer with no words is not an answer. This is what stops a double click from sending twice.
      if (room.pending || !action.text.trim()) return room;
      const position = (room.turns.at(-1)?.position ?? 0) + 1;
      return { ...room, pending: { clientTurnId: action.clientTurnId, text: action.text.trim() }, turns: [...room.turns, { position, speaker: "CANDIDATE", stage: room.stage, text: action.text.trim() }] };
    }
    case "reply": {
      if (!room.pending) return room; // a late duplicate of a reply we already applied
      const at = room.turns.at(-1)!.position + 1;
      return {
        ...room, pending: null, stage: action.reply.stage, question: action.reply.question ?? room.question, readyToFinish: action.reply.readyToFinish,
        turns: [...room.turns, { position: at, speaker: "AI", stage: action.reply.stage, text: action.reply.turn.text }],
        unspoken: action.spoken ? null : action.reply.turn.text, moved: action.reply.stageChanged ? action.reply.stage : null
      };
    }
    // The answer stays on screen as sent, with its id, so "try again" is exactly the same request.
    case "failed": return room;
    // The interviewer's remark about the code. The server stored it as the next turn. Not while an answer is being worked on, which owns the next turn.
    case "reaction": {
      if (room.pending || !action.text.trim()) return room;
      const at = (room.turns.at(-1)?.position ?? 0) + 1;
      return { ...room, turns: [...room.turns, { position: at, speaker: "AI", stage: room.stage, text: action.text.trim() }], unspoken: action.text.trim() };
    }
    case "spoken": return { ...room, unspoken: null };
    case "seen-move": return { ...room, moved: null };
    case "restore": return roomFrom(action.session);
  }
}

/** What to do about a failed answer. Retrying with the same id is always safe: the server answers a repeat with the first reply. */
export type Failure = { retry: "auto" | "manual" | "never"; message: string };
export function classifyFailure(error: unknown): Failure {
  if (!(error instanceof ApiError)) return { retry: "auto", message: "The connection dropped. Your answer was not lost." };
  if (error.status === 401) return { retry: "never", message: "Your session ended. Sign in again, then reopen this interview." };
  switch (error.code) {
    case "AI_PROVIDER_FAILURE": return { retry: "auto", message: "The interviewer did not answer. Your answer was not lost." };
    case "VOICE_TURN_IN_PROGRESS": return { retry: "auto", message: "The interviewer is still working on your answer." };
    case "VOICE_TURN_LIMIT": return { retry: "never", message: "This interview has reached its answer limit. Finish it to get your report." };
    case "VOICE_SESSION_CLOSED": return { retry: "never", message: "This interview has ended." };
    case "VOICE_SESSION_NOT_FOUND": return { retry: "never", message: "That interview no longer exists." };
    case "AI_DISABLED": return { retry: "never", message: "Voice interviews are turned off on this server." };
  }
  if (error.status >= 500 || error.status === 429) return { retry: "manual", message: error.status === 429 ? "Too many requests. Wait a moment and try again." : "The server had a problem. Try again." };
  return { retry: "never", message: error.message };
}

export const MAX_AUTO_RETRIES = 3;
/** Waits 1.5 s, 4 s, 9 s: long enough for a busy provider or a returning connection, short enough to feel alive. */
export const retryDelayMs = (attempt: number) => [1500, 4000, 9000][Math.min(Math.max(attempt, 0), 2)]!;

/** mm:ss, or h:mm:ss after an hour. */
export function clock(startedAt: string | number, now: number): string {
  const total = Math.max(0, Math.floor((now - (typeof startedAt === "number" ? startedAt : Date.parse(startedAt))) / 1000));
  const h = Math.floor(total / 3600), m = Math.floor((total % 3600) / 60), s = total % 60;
  const two = (n: number) => String(n).padStart(2, "0");
  return h ? `${h}:${two(m)}:${two(s)}` : `${two(m)}:${two(s)}`;
}

/** done / current / next for the progress bar. An unknown stage shows nothing as current. */
export const stageStates = (stage: VoiceStage) => STAGE_ORDER.map((s) => ({ stage: s, label: STAGE_LABEL[s], state: STAGE_ORDER.indexOf(s) < STAGE_ORDER.indexOf(stage) ? "done" as const : s === stage ? "current" as const : "next" as const }));
