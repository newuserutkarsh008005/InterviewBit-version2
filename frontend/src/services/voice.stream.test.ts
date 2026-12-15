import { afterEach, describe, expect, it, vi } from "vitest";
import { streamVoiceTurn } from "./voice.ts";

const reply = { turn: { position: 3, text: "A. B." }, stage: "INTRO", stageChanged: false, question: null, readyToFinish: false };
const sse = (events: object[], pieces = 1) => {
  const text = events.map((e) => `data: ${JSON.stringify(e)}\n\n`).join("");
  const size = Math.ceil(text.length / pieces);
  const chunks = Array.from({ length: pieces }, (_, i) => new TextEncoder().encode(text.slice(i * size, (i + 1) * size)));
  return new Response(new ReadableStream({ start(c) { chunks.forEach((x) => c.enqueue(x)); c.close(); } }), { status: 200, headers: { "Content-Type": "text/event-stream" } });
};
const json = (status: number, body: unknown) => new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json" } });
const route = (stream: () => Response, plain?: () => Response) => vi.stubGlobal("fetch", vi.fn(async (url: string) => {
  if (url.includes("/auth/csrf")) return json(200, { data: { csrfToken: "t" } });
  if (url.endsWith("/turns/stream")) return stream();
  return plain ? plain() : json(200, { data: reply });
}));
afterEach(() => vi.unstubAllGlobals());

describe("streamVoiceTurn", () => {
  it("hands over each sentence as it arrives, however the bytes are cut, then the result", async () => {
    route(() => sse([{ type: "sentence", text: "A." }, { type: "sentence", text: "B." }, { type: "done", data: reply }], 9));
    const heard: string[] = [];
    expect(await streamVoiceTurn("i", "c1", "hi", (s) => heard.push(s))).toEqual(reply);
    expect(heard).toEqual(["A.", "B."]);
  });
  it("throws the server's error with its code", async () => {
    route(() => sse([{ type: "sentence", text: "A." }, { type: "error", code: "AI_PROVIDER_FAILURE", message: "no" }]));
    await expect(streamVoiceTurn("i", "c1", "hi", () => {})).rejects.toMatchObject({ code: "AI_PROVIDER_FAILURE" });
  });
  it("throws plain JSON errors from before the stream began", async () => {
    route(() => json(409, { error: { code: "VOICE_TURN_IN_PROGRESS", message: "busy" } }));
    await expect(streamVoiceTurn("i", "c1", "hi", () => {})).rejects.toMatchObject({ status: 409, code: "VOICE_TURN_IN_PROGRESS" });
  });
  it("falls back to the plain call when streaming is not there", async () => {
    route(() => json(404, {}));
    const heard: string[] = [];
    expect(await streamVoiceTurn("i", "c1", "hi", (s) => heard.push(s))).toEqual(reply);
    expect(heard).toEqual(["A. B."]);
  });
  it("treats a connection that ends without a result as a failure to retry", async () => {
    route(() => sse([{ type: "sentence", text: "A." }]));
    await expect(streamVoiceTurn("i", "c1", "hi", () => {})).rejects.toThrow();
  });
});
