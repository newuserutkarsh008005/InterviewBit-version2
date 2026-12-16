import { afterEach, describe, expect, it, vi } from "vitest";
import { ApiError } from "../api.ts";
import { activeVoiceInterview, createVoiceInterview, deleteVoiceInterview, finishVoiceInterview, sendVoiceTurn, uploadResume, voiceError } from "./voice.ts";

type Call = { path: string; init: RequestInit };
function server(replies: Array<{ status?: number; body: unknown }>) {
  const calls: Call[] = [];
  vi.stubGlobal("fetch", vi.fn(async (path: string, init: RequestInit = {}) => {
    calls.push({ path, init });
    if (path === "/api/v1/auth/csrf") return new Response(JSON.stringify({ data: { csrfToken: "tok" } }));
    const next = replies.shift()!;
    return new Response(JSON.stringify(next.body), { status: next.status ?? 200 });
  }));
  return calls;
}
afterEach(() => vi.unstubAllGlobals());

describe("voice client", () => {
  it("creates an interview with the CSRF token and a JSON body", async () => {
    const calls = server([{ body: { data: { id: "i1", stage: "INTRO", turn: { position: 1, text: "Hello" } } } }]);
    const out = await createVoiceInterview({ targetRole: "Dev", level: "mid", resumeText: "r".repeat(60), consent: true });
    expect(out.id).toBe("i1");
    const sent = calls.find((c) => c.path === "/api/v1/voice-interviews")!; // no trailing slash: Vercel does not proxy one
    expect(sent.init.method).toBe("POST");
    expect((sent.init.headers as Record<string, string>)["x-csrf-token"]).toBe("tok");
    expect(JSON.parse(String(sent.init.body)).consent).toBe(true);
  });
  it("uploads the PDF as the raw body with the PDF content type, not JSON", async () => {
    const calls = server([{ body: { data: { text: "cv", pages: 1, truncated: false } } }]);
    const file = new Blob(["%PDF-1.4"], { type: "application/pdf" });
    expect((await uploadResume(file)).pages).toBe(1);
    const sent = calls.find((c) => c.path === "/api/v1/voice-interviews/resume")!;
    expect(sent.init.body).toBe(file);
    expect((sent.init.headers as Record<string, string>)["Content-Type"]).toBe("application/pdf");
    expect((sent.init.headers as Record<string, string>)["x-csrf-token"]).toBe("tok");
  });
  it("deletes by id with the CSRF token", async () => {
    const calls = server([{ body: { data: { deleted: true } } }]);
    await deleteVoiceInterview("a/b");
    const sent = calls.find((c) => c.path.includes("voice-interviews/a"))!;
    expect(sent.path).toBe("/api/v1/voice-interviews/a%2Fb");
    expect(sent.init.method).toBe("DELETE");
  });
  it("sends an answer with its turn id as JSON, and the same id again on a retry", async () => {
    const calls = server([{ body: { data: { turn: { position: 3, text: "ok" }, stage: "INTRO", stageChanged: false, question: null, readyToFinish: false } } }, { body: { data: { turn: { position: 3, text: "ok" }, stage: "INTRO", stageChanged: false, question: null, readyToFinish: false, replayed: true } } }]);
    await sendVoiceTurn("i1", "turn-0001", "hello"); await sendVoiceTurn("i1", "turn-0001", "hello");
    const sent = calls.filter((c) => c.path === "/api/v1/voice-interviews/i1/turns");
    expect(sent).toHaveLength(2);
    for (const c of sent) { expect(c.init.method).toBe("POST"); expect(JSON.parse(String(c.init.body))).toEqual({ clientTurnId: "turn-0001", text: "hello" }); expect((c.init.headers as Record<string, string>)["x-csrf-token"]).toBe("tok"); }
  });
  it("finishes with the CSRF token and no body, and reads the active session with a plain GET", async () => {
    const calls = server([{ body: { data: { report: { summary: "s" } } } }, { body: { data: { active: false, session: null } } }]);
    expect((await finishVoiceInterview("i1")).report.summary).toBe("s");
    expect((await activeVoiceInterview()).active).toBe(false);
    const fin = calls.find((c) => c.path.endsWith("/i1/finish"))!; expect(fin.init.method).toBe("POST"); expect(fin.init.body).toBeUndefined();
    expect(calls.find((c) => c.path.endsWith("/active"))!.init.method).toBeUndefined();
  });
  it("turns the server's error codes into plain sentences", () => {
    for (const code of ["AI_DISABLED", "VOICE_LIMIT", "VOICE_TURN_LIMIT", "NOT_A_PDF", "PDF_TOO_LARGE", "PDF_NO_TEXT", "PDF_UNREADABLE", "AI_PROVIDER_FAILURE", "VOICE_SESSION_ACTIVE", "VOICE_TURN_IN_PROGRESS", "VOICE_SESSION_CLOSED", "VOICE_REPORT_IN_PROGRESS", "NO_QUESTIONS_AVAILABLE"])
      expect(voiceError(new ApiError("raw server text", 400, code))).not.toBe("raw server text");
    expect(voiceError(new ApiError("Custom", 400, "OTHER"))).toBe("Custom");
    expect(voiceError(new ApiError("x", 404))).toMatch(/no voice interview/);
    expect(voiceError(new Error("offline"))).toBe("offline");
  });
});
