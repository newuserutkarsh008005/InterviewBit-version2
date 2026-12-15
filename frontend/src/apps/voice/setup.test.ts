import { describe, expect, it } from "vitest";
import type { VoiceConfig } from "../../services/voice.ts";
import { detectSpeech, EMPTY_FORM, pdfProblem, readMicPermission, setupProblems, toRequest, type SetupForm } from "./setup.ts";

const config: VoiceConfig = {
  enabled: true, levels: ["junior", "mid", "senior"], stages: ["INTRO", "RESUME", "ROLE", "CODING", "WRAPUP"],
  limits: { resumeCharacters: 20000, jobDescriptionCharacters: 8000, answerCharacters: 2000, sourceCodeCharacters: 20000, dailySessions: 3, maxTurns: 40, resumePdfBytes: 2 * 1048576, reactionMinIntervalSec: 45 },
  consentVersion: "voice-consent-v1", consentText: "text"
};
const ok: SetupForm = { targetRole: "Backend Engineer", level: "mid", resumeText: "x".repeat(60), jobDescription: "", consent: true };

describe("setup validation", () => {
  it("lists every missing thing on an empty form, in form order", () => {
    const problems = setupProblems(EMPTY_FORM, config);
    expect(problems).toHaveLength(4);
    expect(problems[0]).toMatch(/role/i); expect(problems[1]).toMatch(/level/i); expect(problems[2]).toMatch(/resume/i); expect(problems[3]).toMatch(/agree/i);
  });
  it("accepts a complete form", () => expect(setupProblems(ok, config)).toEqual([]));
  it("measures the resume after trimming, with the server's 50-character minimum", () => {
    expect(setupProblems({ ...ok, resumeText: `  ${"x".repeat(49)}  ` }, config)).toHaveLength(1);
    expect(setupProblems({ ...ok, resumeText: "x".repeat(50) }, config)).toEqual([]);
  });
  it("uses the server's limits, not fixed ones", () => {
    expect(setupProblems({ ...ok, resumeText: "x".repeat(101) }, { ...config, limits: { ...config.limits, resumeCharacters: 100 } })[0]).toMatch(/1 characters over/);
    expect(setupProblems({ ...ok, jobDescription: "x".repeat(8001) }, config)[0]).toMatch(/job description/i);
    expect(setupProblems({ ...ok, targetRole: "x".repeat(121) }, config)[0]).toMatch(/at most 120/);
    expect(setupProblems({ ...ok, targetRole: " a " }, config)[0]).toMatch(/role/i);
  });
  it("refuses a level the server does not offer", () => expect(setupProblems(ok, { ...config, levels: ["junior"] })[0]).toMatch(/level/i));
  it("requires consent every time", () => expect(setupProblems({ ...ok, consent: false }, config)).toEqual(["Agree to send your text to the AI provider."]));
  it("builds the request with trimmed text, consent true, and no empty job description", () => {
    expect(toRequest({ ...ok, targetRole: "  Backend Engineer ", resumeText: ` ${"x".repeat(60)} ` })).toEqual({ targetRole: "Backend Engineer", level: "mid", resumeText: "x".repeat(60), consent: true });
    expect(toRequest({ ...ok, jobDescription: " Build APIs " }).jobDescription).toBe("Build APIs");
  });
});

describe("PDF check", () => {
  const max = 2 * 1048576;
  it("accepts a PDF by type or by name", () => {
    expect(pdfProblem({ name: "cv.pdf", type: "application/pdf", size: 1000 }, max)).toBeNull();
    expect(pdfProblem({ name: "CV.PDF", type: "", size: 1000 }, max)).toBeNull();
  });
  it("rejects other files, empty files and large files", () => {
    expect(pdfProblem({ name: "cv.docx", type: "application/msword", size: 1000 }, max)).toMatch(/PDF/);
    expect(pdfProblem({ name: "cv.pdf", type: "application/pdf", size: 0 }, max)).toMatch(/empty/);
    expect(pdfProblem({ name: "cv.pdf", type: "application/pdf", size: max + 1 }, max)).toBe("That PDF is larger than 2 MB.");
  });
});

describe("browser support", () => {
  it("full voice needs both listening and speaking", () => {
    expect(detectSpeech({ webkitSpeechRecognition: function () {}, speechSynthesis: {} })).toEqual({ recognition: true, synthesis: true, mode: "voice" });
    expect(detectSpeech({ SpeechRecognition: function () {}, speechSynthesis: {} }).mode).toBe("voice");
  });
  it("Firefox-style browsers fall back to typing, and can still speak", () => {
    expect(detectSpeech({ speechSynthesis: {} })).toEqual({ recognition: false, synthesis: true, mode: "typing" });
    expect(detectSpeech({}).mode).toBe("typing");
  });
  it("listening without speaking is its own mode", () => expect(detectSpeech({ webkitSpeechRecognition: function () {} }).mode).toBe("listen-only"));
});

describe("microphone permission", () => {
  it("reports the three real states without asking for the microphone", async () => {
    for (const state of ["granted", "prompt", "denied"] as const)
      expect(await readMicPermission({ mediaDevices: {}, permissions: { query: async () => ({ state }) } })).toBe(state);
  });
  it("is unavailable without media devices, unknown when the browser cannot say", async () => {
    expect(await readMicPermission({ permissions: { query: async () => ({ state: "granted" }) } })).toBe("unavailable");
    expect(await readMicPermission({ mediaDevices: {} })).toBe("unknown");
    expect(await readMicPermission({ mediaDevices: {}, permissions: { query: async () => { throw new TypeError("not supported"); } } })).toBe("unknown");
    expect(await readMicPermission({ mediaDevices: {}, permissions: { query: async () => ({ state: "weird" }) } })).toBe("unknown");
  });
});
