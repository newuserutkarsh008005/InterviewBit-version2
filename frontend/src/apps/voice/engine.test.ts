import { describe, expect, it } from "vitest";
import { shouldListen, worthSending, createListener, createSpeaker, IDLE, levelFromBytes, listenError, nextPhase, shouldStopSpeaking, smooth, splitForSpeech, type PhaseEvent, type PhaseState } from "./engine.ts";

const run = (events: PhaseEvent[], from: PhaseState = IDLE) => events.reduce(nextPhase, from);

describe("interviewer state", () => {
  it("follows a normal turn: speak, listen, think, reply, speak", () => {
    expect(run(["speak-start"]).phase).toBe("speaking");
    expect(run(["speak-start", "speak-end"])).toEqual(IDLE);
    expect(run(["listen-start"]).phase).toBe("listening");
    expect(run(["listen-start", "listen-end"])).toEqual(IDLE);
    expect(run(["listen-start", "listen-end", "submit"]).phase).toBe("thinking");
    expect(run(["submit", "reply"])).toEqual(IDLE);
  });
  it("lets the candidate talk over the interviewer, and says so", () => {
    const before = run(["speak-start"]);
    const after = nextPhase(before, "heard");
    expect(after).toEqual({ phase: "listening", interrupted: true });
    expect(shouldStopSpeaking(before, after)).toBe(true);
    expect(shouldStopSpeaking(IDLE, nextPhase(IDLE, "listen-start"))).toBe(false);
  });
  it("does not start speaking over a candidate who is talking", () => expect(run(["listen-start", "speak-start"]).phase).toBe("listening"));
  it("ignores stale ends: a late speak-end cannot cancel listening, a late reply cannot cancel speaking", () => {
    expect(run(["listen-start", "speak-end"]).phase).toBe("listening");
    expect(run(["speak-start", "reply"]).phase).toBe("speaking");
    expect(run(["speak-start", "listen-end"]).phase).toBe("speaking");
  });
  it("resets", () => expect(run(["listen-start", "reset"])).toEqual(IDLE));
});

describe("splitting speech", () => {
  it("speaks sentence by sentence", () => expect(splitForSpeech("Hello there. How are you? Fine!")).toEqual(["Hello there.", "How are you?", "Fine!"]));
  it("keeps text without punctuation and drops empty input", () => { expect(splitForSpeech("no punctuation here")).toEqual(["no punctuation here"]); expect(splitForSpeech("  \n ")).toEqual([]); });
  it("cuts a very long sentence near the limit, never losing words", () => {
    const long = Array.from({ length: 60 }, (_, i) => `word${i}`).join(" ");
    const parts = splitForSpeech(long, 80);
    expect(parts.length).toBeGreaterThan(3);
    expect(parts.every((p) => p.length <= 80)).toBe(true);
    expect(parts.join(" ")).toBe(long);
  });
});

function fakeSynth() {
  const spoken: Array<{ text: string; u: any }> = [];
  let cancels = 0;
  return {
    spoken, get cancels() { return cancels; },
    host: { speak: (u: any) => spoken.push({ text: u.text, u }), cancel: () => { cancels++; }, getVoices: () => [{ lang: "en-GB", name: "b" }, { lang: "en-US", name: "c", default: true }, { lang: "en_IN", name: "a" }] },
    make: (text: string) => ({ text, lang: "", rate: 0, onstart: null, onend: null, onerror: null }) as any
  };
}

describe("speaker", () => {
  it("speaks each sentence, reports start on the first and end on the last, and picks the matching voice", () => {
    const s = fakeSynth(); const log: string[] = [];
    createSpeaker(s.host, s.make).speak("One. Two.", { onStart: () => log.push("start"), onEnd: () => log.push("end") });
    expect(s.spoken.map((x) => x.text)).toEqual(["One.", "Two."]);
    expect(s.spoken[0]!.u.voice.name).toBe("a");
    s.spoken[0]!.u.onstart(); s.spoken[0]!.u.onend?.(); s.spoken[1]!.u.onend();
    expect(log).toEqual(["start", "end"]);
  });
  it("prefers an Indian English voice, then British, over the default", () => {
    const s = fakeSynth();
    s.host.getVoices = () => [{ lang: "en-US", name: "c", default: true }, { lang: "en-GB", name: "b" }];
    createSpeaker(s.host, s.make).speak("Hello there.");
    expect(s.spoken[0]!.u.voice.name).toBe("b");
    expect(s.spoken[0]!.u.lang).toBe("en-IN");
  });
  it("ignores the end of a line that was cut off, so it cannot end the next one", () => {
    const s = fakeSynth(); const log: string[] = []; const speaker = createSpeaker(s.host, s.make);
    speaker.speak("First.", { onEnd: () => log.push("first-end") });
    const first = s.spoken[0]!.u;
    speaker.speak("Second.", { onEnd: () => log.push("second-end") });
    first.onend();
    expect(log).toEqual([]);
    s.spoken[1]!.u.onend();
    expect(log).toEqual(["second-end"]);
  });
  it("cancel stops the synthesiser and silences old callbacks", () => {
    const s = fakeSynth(); const log: string[] = []; const speaker = createSpeaker(s.host, s.make);
    speaker.speak("Hello.", { onEnd: () => log.push("end") });
    const before = s.cancels; speaker.cancel();
    expect(s.cancels).toBe(before + 1);
    s.spoken[0]!.u.onend(); expect(log).toEqual([]);
  });
  it("treats an interruption error as a normal cancel, but reports a real failure once", () => {
    const s = fakeSynth(); const errors: string[] = []; const speaker = createSpeaker(s.host, s.make);
    speaker.speak("A. B.", { onError: (r) => errors.push(r) });
    s.spoken[0]!.u.onerror({ error: "interrupted" }); expect(errors).toEqual([]);
    s.spoken[0]!.u.onerror({ error: "synthesis-failed" }); s.spoken[1]!.u.onerror({ error: "synthesis-failed" });
    expect(errors).toEqual(["synthesis-failed"]);
  });
  it("when muted it says nothing but still reports start and end, so the interview never waits for sound", () => {
    const s = fakeSynth(); const log: string[] = []; const speaker = createSpeaker(s.host, s.make);
    speaker.setMuted(true);
    speaker.speak("Hello.", { onStart: () => log.push("start"), onEnd: () => log.push("end") });
    expect(s.spoken).toHaveLength(0); expect(log).toEqual(["start", "end"]); expect(speaker.muted).toBe(true);
  });
  it("muting while speaking cuts the voice off at once", () => {
    const s = fakeSynth(); const speaker = createSpeaker(s.host, s.make);
    speaker.speak("Hello."); const before = s.cancels; speaker.setMuted(true);
    expect(s.cancels).toBeGreaterThan(before);
  });
});

function fakeRecognition() {
  const made: any[] = [];
  class R { lang = ""; continuous = false; interimResults = false; onresult: any = null; onerror: any = null; onstart: any = null; onend: any = null; stopped = false; aborted = false;
    constructor() { made.push(this); } start() { this.onstart?.(); } stop() { this.stopped = true; } abort() { this.aborted = true; } }
  return { made, R: R as any };
}
const result = (text: string, isFinal: boolean) => Object.assign([{ transcript: text }], { isFinal });

describe("listener", () => {
  it("builds finished text and a live preview, and gives everything once when the browser ends", () => {
    const { made, R } = fakeRecognition(); const seen: any[] = []; const ended: string[] = [];
    const l = createListener(R, { onText: (h) => seen.push(h), onEnd: (s) => ended.push(s) }, "en-GB");
    l.start();
    const r = made[0]; expect(r.lang).toBe("en-GB"); expect(r.continuous && r.interimResults).toBe(true);
    r.onresult({ resultIndex: 0, results: [result("hello", false)] });
    r.onresult({ resultIndex: 0, results: [result("hello world", true), result("this is", false)] });
    expect(seen.at(-1)).toEqual({ final: "hello world", interim: "this is" });
    l.stop(); expect(r.stopped).toBe(true); r.onend();
    expect(ended).toEqual(["hello world this is"]);
    expect(l.active).toBe(false);
  });
  it("starts fresh each time and ignores a second start while listening", () => {
    const { made, R } = fakeRecognition(); const l = createListener(R, {});
    l.start(); l.start(); expect(made).toHaveLength(1);
  });
  it("abort throws the words away and never reports an end", () => {
    const { made, R } = fakeRecognition(); const ended: string[] = []; const l = createListener(R, { onEnd: (s) => ended.push(s) });
    l.start(); made[0].onresult({ resultIndex: 0, results: [result("secret", true)] });
    l.abort(); made[0].onend();
    expect(made[0].aborted).toBe(true); expect(ended).toEqual([]); expect(l.active).toBe(false);
  });
  it("reports failures in plain words, and not our own abort", () => {
    const { made, R } = fakeRecognition(); const errors: string[] = []; const l = createListener(R, { onError: (e) => errors.push(e.kind) });
    l.start(); made[0].onerror({ error: "not-allowed" }); made[0].onerror({ error: "aborted" }); made[0].onerror({ error: "no-speech" });
    expect(errors).toEqual(["permission", "silence"]);
    expect(listenError("network")?.kind).toBe("network"); expect(listenError("audio-capture")?.kind).toBe("no-microphone"); expect(listenError("weird")?.kind).toBe("other");
  });
  it("reports a start that throws, such as listening twice at once", () => {
    const errors: string[] = []; class Bad { start() { throw new Error("already started"); } stop() {} abort() {} }
    const l = createListener(Bad as any, { onError: (e) => errors.push(e.kind) }); l.start();
    expect(errors).toEqual(["other"]); expect(l.active).toBe(false);
  });
});

describe("loudness", () => {
  it("is 0 for silence and rises with volume, capped at 1", () => {
    expect(levelFromBytes([])).toBe(0);
    expect(levelFromBytes(new Uint8Array(64).fill(128))).toBe(0);
    expect(levelFromBytes(Uint8Array.from({ length: 64 }, (_, i) => (i % 2 ? 150 : 106)))).toBeGreaterThan(0.3);
    expect(levelFromBytes(Uint8Array.from({ length: 64 }, (_, i) => (i % 2 ? 255 : 0)))).toBe(1);
  });
  it("smooths: rises at once, falls slowly", () => { expect(smooth(0.2, 0.8)).toBe(0.8); expect(smooth(1, 0)).toBeCloseTo(0.82); });
});

describe("speaker stream", () => {
  it("starts speaking with the first sentence and ends after the last one has been spoken", () => {
    const s = fakeSynth(); const log: string[] = [];
    const line = createSpeaker(s.host, s.make).stream({ onStart: () => log.push("start"), onEnd: () => log.push("end") });
    line.push("One.");
    expect(s.spoken.map((x) => x.text)).toEqual(["One."]);
    s.spoken[0]!.u.onstart();
    line.push("Two.");
    s.spoken[0]!.u.onend();
    line.end();
    expect(log).toEqual(["start"]); // the second sentence is still to be spoken
    s.spoken[1]!.u.onend();
    expect(log).toEqual(["start", "end"]);
  });
  it("does not end early when the sentences finish before the reply does", () => {
    const s = fakeSynth(); const log: string[] = [];
    const line = createSpeaker(s.host, s.make).stream({ onEnd: () => log.push("end") });
    line.push("One."); s.spoken[0]!.u.onend();
    expect(log).toEqual([]);
    line.end();
    expect(log).toEqual(["end"]);
  });
  it("carries on at once when muted or when nothing was said", () => {
    const s = fakeSynth(); const log: string[] = [];
    const speaker = createSpeaker(s.host, s.make); speaker.setMuted(true);
    const line = speaker.stream({ onStart: () => log.push("start"), onEnd: () => log.push("end") });
    line.push("Hello."); line.end();
    expect(s.spoken).toHaveLength(0);
    expect(log).toEqual(["start", "end"]);
  });
  it("is cut off by a newer line", () => {
    const s = fakeSynth(); const log: string[] = [];
    const speaker = createSpeaker(s.host, s.make);
    const old = speaker.stream({ onEnd: () => log.push("old end") });
    old.push("Old."); speaker.cancel(); old.push("Late."); old.end();
    expect(s.spoken).toHaveLength(1); expect(log).toEqual([]);
  });
});

describe("hands-free listening", () => {
  const base = { handsFree: true, micOn: true, halted: false, aiTurn: false, phase: "idle" as const, hidden: false };
  it("listens on the candidate's turn, and keeps listening while they talk", () => {
    expect(shouldListen(base)).toBe(true);
    expect(shouldListen({ ...base, phase: "listening" })).toBe(true);
  });
  it("closes the microphone while the interviewer speaks or thinks, or when muted, hidden, stopped or not hands-free", () => {
    for (const change of [{ aiTurn: true }, { phase: "speaking" as const }, { phase: "thinking" as const }, { micOn: false }, { hidden: true }, { halted: true }, { handsFree: false }])
      expect(shouldListen({ ...base, ...change }), JSON.stringify(change)).toBe(false);
  });
  it("does not send a cough or a stray letter", () => {
    expect(worthSending("")).toBe(false); expect(worthSending(" a ")).toBe(false); expect(worthSending("...")).toBe(false);
    expect(worthSending("yes")).toBe(true); expect(worthSending("It runs in O(n)")).toBe(true);
  });
  it("prefers a natural voice for the language over a flat default", () => {
    const voices = [{ lang: "en-IN", name: "Plain", default: true }, { lang: "en-IN", name: "Microsoft Neerja Online (Natural)" }, { lang: "en-US", name: "Eddy (compact)" }];
    const spoken: Array<{ voice?: { name: string } }> = [];
    const speaker = createSpeaker({ speak: (u: never) => spoken.push(u), cancel() {}, getVoices: () => voices }, (text) => ({ text, lang: "", rate: 1, onstart: null, onend: null, onerror: null }) as never);
    speaker.speak("Hello there.");
    expect(spoken[0]!.voice!.name).toBe("Microsoft Neerja Online (Natural)");
  });
});
