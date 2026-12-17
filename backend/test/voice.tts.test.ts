import { describe, expect, it } from "vitest";
import { audioToWav, synthesize, wavFromPcm } from "../src/modules/voice/tts.js";

const env = { VOICE_TTS_ENABLED: "true", VOICE_TTS_PROVIDERS: "azure,gemini,groq", GROQ_API_KEY: "", AZURE_SPEECH_KEY: "", AZURE_SPEECH_REGION: "", VOICE_TTS_AZURE_VOICE: "en-IN-NeerjaNeural", VOICE_TTS_MODELS: "m", AI_API_KEY: "k", AI_BASE_URL: "", VOICE_TTS_VOICE: "Achird", VOICE_TTS_LANGUAGE: "en-IN", VOICE_TTS_TIMEOUT: 5000 } as never;
const reply = (data: Buffer, mimeType: string) => new Response(JSON.stringify({ candidates: [{ content: { parts: [{ inlineData: { mimeType, data: data.toString("base64") } }] } }] }));

describe("the interviewer's voice", () => {
  it("wraps raw 16-bit PCM in a playable WAV header and leaves a WAV alone", () => {
    const wav = wavFromPcm(Buffer.alloc(480), 24000);
    expect(wav.subarray(0, 4).toString()).toBe("RIFF"); expect(wav.readUInt32LE(24)).toBe(24000); expect(wav.length).toBe(44 + 480);
    expect(audioToWav("audio/L16;codec=pcm;rate=16000", Buffer.alloc(100)).readUInt32LE(24)).toBe(16000);
    expect(audioToWav("audio/wav", wav)).toBe(wav);
  });
  it("asks for the configured voice and language, sends the line exactly as given, and returns audio", async () => {
    let sent: any; let key = "";
    const { audio } = await synthesize(env, "Right, got it.", async (_url, init) => { sent = JSON.parse(String(init?.body)); key = (init?.headers as Record<string, string>)["x-goog-api-key"]!; return reply(Buffer.alloc(10), "audio/L16;rate=24000"); });
    expect(audio.subarray(0, 4).toString()).toBe("RIFF"); expect(key).toBe("k");
    expect(sent.generationConfig.speechConfig).toMatchObject({ languageCode: "en-IN", voiceConfig: { prebuiltVoiceConfig: { voiceName: "Achird" } } });
    expect(sent.contents[0].parts[0].text).toBe("Right, got it.");
  });
  it("tries once more when the model finishes without audio, then reports a short code", async () => {
    let calls = 0;
    const empty = async () => { calls++; return new Response(JSON.stringify({ candidates: [{ finishReason: "OTHER" }] })); };
    await expect(synthesize(env, "Hi", empty)).rejects.toMatchObject({ code: "PROVIDER_UNAVAILABLE" });
    expect(calls).toBe(2);
    let n = 0;
    expect((await synthesize(env, "Hi", async () => (++n === 1 ? new Response("{}", { status: 503 }) : reply(Buffer.alloc(4), "audio/wav")))).audio.length).toBeGreaterThan(0);
  });
  it("does not retry a refused request or a quota error, and does nothing when switched off", async () => {
    let calls = 0;
    await expect(synthesize(env, "Hi", async () => { calls++; return new Response("{}", { status: 400 }); })).rejects.toMatchObject({ code: "PROVIDER_REJECTED" });
    await expect(synthesize(env, "Hi", async () => { calls++; return new Response("{}", { status: 429 }); })).rejects.toMatchObject({ code: "PROVIDER_QUOTA" });
    expect(calls).toBe(2);
    await expect(synthesize({ ...(env as object), VOICE_TTS_ENABLED: "false" } as never, "Hi")).rejects.toMatchObject({ code: "PROVIDER_NOT_CONFIGURED" });
  });
  it("uses Azure first with an SSML request, escaping the line", async () => {
    let url = "", headers: Record<string, string> = {}, body = "";
    const azure = { ...(env as object), AZURE_SPEECH_KEY: "az", AZURE_SPEECH_REGION: "centralindia" } as never;
    const wav = wavFromPcm(Buffer.alloc(20));
    const made = await synthesize(azure, "Tom & <Jerry>", async (u, init) => { url = String(u); headers = init?.headers as never; body = String(init?.body); return new Response(wav); });
    expect(made.via).toBe("azure"); expect(url).toBe("https://centralindia.tts.speech.microsoft.com/cognitiveservices/v1");
    expect(headers["Ocp-Apim-Subscription-Key"]).toBe("az"); expect(body).toContain("en-IN-NeerjaNeural"); expect(body).toContain("Tom &amp; &lt;Jerry&gt;");
  });
  it("hands over to the next voice when the first is out of quota, and names the one that worked", async () => {
    const both = { ...(env as object), AZURE_SPEECH_KEY: "az", AZURE_SPEECH_REGION: "centralindia", VOICE_TTS_MODELS: "m1,m2" } as never;
    const seen: string[] = [];
    const made = await synthesize(both, "Hi", async (u) => { seen.push(String(u)); return /azure|tts\.speech/.test(String(u)) || String(u).includes("m1:") ? new Response("{}", { status: 429 }) : reply(Buffer.alloc(8), "audio/wav"); });
    expect(made.via).toBe("m2"); expect(seen.length).toBe(3);
    await expect(synthesize(both, "Hi", async () => new Response("{}", { status: 429 }))).rejects.toMatchObject({ code: "PROVIDER_QUOTA" });
  });
  it("falls back to Groq last, and leaves lines over 200 characters to the other voices", async () => {
    const g = { ...(env as object), AI_API_KEY: "", GROQ_API_KEY: "gk" } as never;
    let auth = "";
    const made = await synthesize(g, "Short line.", async (_u, init) => { auth = (init?.headers as Record<string, string>).Authorization!; return new Response(wavFromPcm(Buffer.alloc(8))); });
    expect(made.via).toBe("groq"); expect(auth).toBe("Bearer gk");
    await expect(synthesize(g, "x".repeat(250), async () => new Response(wavFromPcm(Buffer.alloc(8))))).rejects.toMatchObject({ code: "PROVIDER_REJECTED" });
  });
  it("hands over at once when a voice fails, and does not wait for one that is only slow", async () => {
    const two = { ...(env as object), VOICE_TTS_MODELS: "slow-model,fast-model" } as typeof env;
    const order: string[] = [];
    const started = Date.now();
    const out = await synthesize(two, "Hello there", async (url) => {
      const slow = String(url).includes("slow-model"); order.push(slow ? "slow" : "fast");
      if (slow) { await new Promise((r) => setTimeout(r, 400)); return reply(Buffer.alloc(4), "audio/wav"); }
      return reply(Buffer.alloc(8), "audio/wav");
    }, 50);
    expect(order).toEqual(["slow", "fast"]);
    expect(out.via).toBe("fast-model");
    expect(Date.now() - started).toBeLessThan(350);
    const failing = await synthesize(two, "Hello again", async (url) => (String(url).includes("slow-model") ? new Response("{}", { status: 400 }) : reply(Buffer.alloc(4), "audio/wav")), 5000);
    expect(failing.via).toBe("fast-model");
  });
});
