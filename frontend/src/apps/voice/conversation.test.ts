import { describe, expect, it } from "vitest";
import { ApiError } from "../../api.ts";
import type { TurnReply, VoiceSession } from "../../services/voice.ts";
import { classifyFailure, clock, newTurnId, retryDelayMs, roomFrom, roomReducer, stageStates, type Room } from "./conversation.ts";

const session: Pick<VoiceSession, "turns" | "stage" | "question" | "readyToFinish"> = { turns: [{ position: 1, speaker: "AI", stage: "INTRO", text: "Hello" }], stage: "INTRO", question: null, readyToFinish: false };
const reply = (over: Partial<TurnReply> = {}): TurnReply => ({ turn: { position: 3, text: "Nice." }, stage: "INTRO", stageChanged: false, question: null, readyToFinish: false, ...over });
const start = (): Room => roomFrom(session);

describe("room", () => {
  it("shows the answer at once and holds it as pending", () => {
    const r = roomReducer(start(), { type: "send", clientTurnId: "id-1", text: "  I built it  " });
    expect(r.turns.at(-1)).toMatchObject({ position: 2, speaker: "CANDIDATE", text: "I built it" });
    expect(r.pending).toEqual({ clientTurnId: "id-1", text: "I built it" });
  });
  it("sends one answer at a time: a double click or a second answer while waiting changes nothing", () => {
    const once = roomReducer(start(), { type: "send", clientTurnId: "id-1", text: "first" });
    expect(roomReducer(once, { type: "send", clientTurnId: "id-2", text: "second" })).toBe(once);
  });
  it("ignores empty answers", () => expect(roomReducer(start(), { type: "send", clientTurnId: "x", text: "   " })).toEqual(start()));
  it("adds the interviewer's reply, clears pending and queues it to be spoken", () => {
    const r = roomReducer(roomReducer(start(), { type: "send", clientTurnId: "id-1", text: "hi" }), { type: "reply", reply: reply() });
    expect(r.pending).toBeNull(); expect(r.turns.map((t) => t.speaker)).toEqual(["AI", "CANDIDATE", "AI"]); expect(r.turns.at(-1)!.position).toBe(3);
    expect(r.unspoken).toBe("Nice."); expect(r.moved).toBeNull();
    expect(roomReducer(r, { type: "spoken" }).unspoken).toBeNull();
  });
  it("a repeated reply is applied once", () => {
    const sent = roomReducer(start(), { type: "send", clientTurnId: "id-1", text: "hi" });
    const once = roomReducer(sent, { type: "reply", reply: reply() });
    expect(roomReducer(once, { type: "reply", reply: reply() })).toBe(once);
  });
  it("follows the server's stage change, keeps the coding question and the finish flag", () => {
    const q = { slug: "two-sum", title: "Two Sum" };
    const r = roomReducer(roomReducer(start(), { type: "send", clientTurnId: "a", text: "ok" }), { type: "reply", reply: reply({ stage: "CODING", stageChanged: true, question: q, readyToFinish: true }) });
    expect(r.stage).toBe("CODING"); expect(r.moved).toBe("CODING"); expect(r.question).toEqual(q); expect(r.readyToFinish).toBe(true);
    expect(roomReducer(r, { type: "seen-move" }).moved).toBeNull();
  });
  it("keeps the question when a later reply does not repeat it", () => {
    const q = { slug: "two-sum", title: "Two Sum" };
    const inCoding = { ...start(), stage: "CODING" as const, question: q };
    expect(roomReducer(roomReducer(inCoding, { type: "send", clientTurnId: "a", text: "x" }), { type: "reply", reply: reply({ stage: "CODING" }) }).question).toEqual(q);
  });
  it("adds the interviewer's remark about the code as the next turn and queues it to be spoken", () => {
    const r = roomReducer({ ...start(), stage: "CODING" }, { type: "reaction", text: " Check your loop bound. " });
    expect(r.turns.at(-1)).toEqual({ position: 2, speaker: "AI", stage: "CODING", text: "Check your loop bound." });
    expect(r.unspoken).toBe("Check your loop bound.");
  });
  it("drops a remark that arrives while an answer is being worked on, and empty remarks", () => {
    const sent = roomReducer(start(), { type: "send", clientTurnId: "a", text: "x" });
    expect(roomReducer(sent, { type: "reaction", text: "late" })).toBe(sent);
    expect(roomReducer(start(), { type: "reaction", text: "  " })).toEqual(start());
  });
  it("a failure keeps the answer and its id, so a retry is the same request", () => {
    const sent = roomReducer(start(), { type: "send", clientTurnId: "id-1", text: "hi" });
    const failed = roomReducer(sent, { type: "failed" });
    expect(failed.pending).toEqual({ clientTurnId: "id-1", text: "hi" });
    expect(failed.turns).toHaveLength(2);
  });
  it("restores from the server's copy and drops any local pending state", () => {
    const sent = roomReducer(start(), { type: "send", clientTurnId: "a", text: "x" });
    expect(roomReducer(sent, { type: "restore", session: { ...session, id: "i", status: "ACTIVE", targetRole: "r", level: "mid", startedAt: "", finishedAt: null, resumeChars: 1 } })).toEqual(start());
  });
  it("makes distinct turn ids long enough for the server's 8 to 100 character rule", () => {
    const a = newTurnId(), b = newTurnId();
    expect(a).not.toBe(b); expect(a.length).toBeGreaterThanOrEqual(8); expect(a.length).toBeLessThanOrEqual(100);
  });
});

describe("failures", () => {
  it("retries lost connections and provider failures by itself, and busy-with-your-answer too", () => {
    expect(classifyFailure(new TypeError("Failed to fetch")).retry).toBe("auto");
    expect(classifyFailure(new ApiError("x", 502, "AI_PROVIDER_FAILURE")).retry).toBe("auto");
    expect(classifyFailure(new ApiError("x", 409, "VOICE_TURN_IN_PROGRESS")).retry).toBe("auto");
  });
  it("stops for limits, ended interviews, a lost session and a disabled service", () => {
    for (const [status, code] of [[409, "VOICE_TURN_LIMIT"], [409, "VOICE_SESSION_CLOSED"], [404, "VOICE_SESSION_NOT_FOUND"], [503, "AI_DISABLED"], [401, undefined]] as const)
      expect(classifyFailure(new ApiError("x", status, code)).retry).toBe("never");
  });
  it("leaves other server errors and rate limits to the person", () => {
    expect(classifyFailure(new ApiError("x", 500)).retry).toBe("manual");
    expect(classifyFailure(new ApiError("x", 429)).message).toMatch(/wait/i);
    expect(classifyFailure(new ApiError("Specific", 400, "OTHER"))).toEqual({ retry: "never", message: "Specific" });
  });
  it("waits longer each time and never past the last step", () => { expect([0, 1, 2, 3, 9].map(retryDelayMs)).toEqual([1500, 4000, 9000, 9000, 9000]); expect(retryDelayMs(-1)).toBe(1500); });
});

describe("timer and stages", () => {
  it("counts up as mm:ss, then h:mm:ss, and never goes negative", () => {
    expect(clock(0, 0)).toBe("00:00"); expect(clock(0, 754_000)).toBe("12:34"); expect(clock(0, 3_725_000)).toBe("1:02:05"); expect(clock(5000, 1000)).toBe("00:00");
    expect(clock("2026-01-01T00:00:00Z", Date.parse("2026-01-01T00:00:09Z"))).toBe("00:09");
  });
  it("marks earlier stages done, the current one, and later ones next", () => {
    expect(stageStates("ROLE").map((s) => s.state)).toEqual(["done", "done", "current", "next", "next"]);
    expect(stageStates("INTRO").map((s) => s.label)).toEqual(["Intro", "Resume", "Role", "Coding", "Wrap-up"]);
  });
});
