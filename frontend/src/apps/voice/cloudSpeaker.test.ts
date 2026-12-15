import { describe, expect, it } from "vitest";
import { chunkForCloud, createCloudSpeaker, type CloudDeps } from "./cloudSpeaker.ts";

const tick = () => new Promise((r) => setTimeout(r, 0));
function setup(over: Partial<CloudDeps> = {}) {
  const log: string[] = [];
  const deps: CloudDeps = {
    retryDelayMs: 0,
    fetchAudio: async (text) => { log.push(`fetch:${text}`); return new Blob([text]); },
    play: (_blob, started) => { log.push("play"); started(); return { done: Promise.resolve(), stop() { log.push("stop"); } }; },
    onSkip: () => log.push("skip"), ...over
  };
  return { log, speaker: createCloudSpeaker(deps) };
}

describe("the natural voice", () => {
  it("starts with the first sentence alone and groups the rest", () => {
    expect(chunkForCloud("One. Two. Three.")).toEqual(["One.", "Two. Three."]);
    expect(chunkForCloud("Just one.")).toEqual(["Just one."]);
  });
  it("speaks each piece in order and reports start once and end once", async () => {
    const { speaker, log } = setup(); const events: string[] = [];
    speaker.speak("Right. Got it. Tell me more.", { onStart: () => events.push("start"), onEnd: () => events.push("end") });
    await tick(); await tick(); await tick();
    expect(events).toEqual(["start", "end"]);
    expect(log.filter((l) => l.startsWith("fetch")).length).toBe(2); expect(log.filter((l) => l === "play").length).toBe(2);
  });
  it("speaks a streamed reply sentence by sentence", async () => {
    const { speaker, log } = setup(); const events: string[] = [];
    const s = speaker.stream({ onStart: () => events.push("start"), onEnd: () => events.push("end") });
    s.push("First."); await tick(); await tick(); s.push("Second."); s.end();
    await tick(); await tick(); await tick();
    expect(events).toEqual(["start", "end"]); expect(log.filter((l) => l === "play").length).toBe(2);
  });
  it("tries a failed line once more, and skips it without ever using another voice", async () => {
    let calls = 0;
    const { speaker, log } = setup({ fetchAudio: async () => { calls++; throw new Error("down"); } });
    const ends: number[] = [];
    for (let i = 0; i < 2; i++) { speaker.speak(`Line ${i}.`, { onEnd: () => ends.push(i) }); for (let t = 0; t < 6; t++) await tick(); }
    expect(ends).toEqual([0, 1]); expect(calls).toBe(4); expect(log.filter((l) => l === "skip").length).toBe(2); expect(log).not.toContain("play");
  });
  it("recovers when the second try works", async () => {
    let calls = 0;
    const { speaker, log } = setup({ fetchAudio: async () => { if (++calls === 1) throw new Error("blip"); return new Blob(["x"]); } });
    speaker.speak("One line.", {}); for (let t = 0; t < 6; t++) await tick();
    expect(log).toContain("play"); expect(log).not.toContain("skip");
  });
  it("skips a line when the player is blocked", async () => {
    const { speaker, log } = setup({ play: () => ({ done: Promise.reject(new Error("blocked")), stop() {} }) });
    let ended = false; speaker.speak("Hello there.", { onEnd: () => { ended = true; } });
    for (let t = 0; t < 6; t++) await tick();
    expect(ended).toBe(true); expect(log).toContain("skip");
  });
  it("carries on at once when muted, and stops audio on cancel", async () => {
    const { speaker, log } = setup(); const events: string[] = [];
    speaker.setMuted(true); speaker.speak("Quiet.", { onStart: () => events.push("start"), onEnd: () => events.push("end") });
    expect(events).toEqual(["start", "end"]); expect(log.some((l) => l.startsWith("fetch"))).toBe(false);
    speaker.setMuted(false); speaker.cancel();
  });
  it("a cancelled line never reports its end", async () => {
    let release: (b: Blob) => void = () => {};
    const { speaker } = setup({ fetchAudio: () => new Promise<Blob>((r) => { release = r; }) });
    let ended = false; speaker.speak("Slow line.", { onEnd: () => { ended = true; } });
    speaker.cancel(); release(new Blob(["x"])); await tick(); await tick();
    expect(ended).toBe(false);
  });
});
