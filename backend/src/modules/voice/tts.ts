/*
 * The interviewer's voice: a neural speech model turns one short line of the interviewer's own words into audio. Nothing the candidate said,
 * wrote or uploaded is ever sent here, and the audio is returned to the browser and not stored.
 */
import type { Environment } from "../../config/environment.js";
import { AiProviderError } from "../ai/gemini.provider.js";

export const TTS_MAX_CHARS = 500;
// No style instruction is added to the line: the speech models read it aloud. The accent comes from the language code and the voice.

/** A 16-bit mono PCM stream as a WAV file, which every browser can play. */
export function wavFromPcm(pcm: Buffer, sampleRate = 24000, channels = 1): Buffer {
  const header = Buffer.alloc(44);
  header.write("RIFF", 0); header.writeUInt32LE(36 + pcm.length, 4); header.write("WAVE", 8); header.write("fmt ", 12);
  header.writeUInt32LE(16, 16); header.writeUInt16LE(1, 20); header.writeUInt16LE(channels, 22); header.writeUInt32LE(sampleRate, 24);
  header.writeUInt32LE(sampleRate * channels * 2, 28); header.writeUInt16LE(channels * 2, 32); header.writeUInt16LE(16, 34);
  header.write("data", 36); header.writeUInt32LE(pcm.length, 40);
  return Buffer.concat([header, pcm]);
}

/** Models answer either as WAV or as raw 16-bit PCM with its sample rate in the type, for example `audio/L16;codec=pcm;rate=24000`. */
export function audioToWav(mime: string, data: Buffer): Buffer {
  if (/wav|wave/i.test(mime) || data.subarray(0, 4).toString("ascii") === "RIFF") return data;
  const rate = Number(/rate=(\d+)/i.exec(mime)?.[1]) || 24000;
  return wavFromPcm(data, rate);
}

const escapeXml = (text: string) => text.replace(/[<>&'"]/g, (c) => ({ "<": "&lt;", ">": "&gt;", "&": "&amp;", "'": "&apos;", '"': "&quot;" })[c]!);

type Backend = { name: string; run: (text: string, fetcher: typeof fetch) => Promise<Buffer> };

async function call(env: Environment, fetcher: typeof fetch, url: string, init: RequestInit, read: (response: Response) => Promise<Buffer | null>): Promise<Buffer> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), env.VOICE_TTS_TIMEOUT);
  try {
    const response = await fetcher(url, { ...init, signal: controller.signal });
    if (response.status === 429) throw new AiProviderError("PROVIDER_QUOTA", true);
    if (response.status >= 500) throw new AiProviderError("PROVIDER_UNAVAILABLE", true);
    if (!response.ok) throw new AiProviderError("PROVIDER_REJECTED", false);
    const audio = await read(response);
    if (!audio) throw new AiProviderError("PROVIDER_UNAVAILABLE", true);
    return audio;
  } catch (error) {
    if (error instanceof AiProviderError) throw error;
    throw new AiProviderError((error as Error)?.name === "AbortError" ? "PROVIDER_TIMEOUT" : "PROVIDER_UNAVAILABLE", true);
  } finally { clearTimeout(timer); }
}

function azure(env: Environment): Backend | null {
  if (!env.AZURE_SPEECH_KEY || !env.AZURE_SPEECH_REGION) return null;
  const url = `https://${encodeURIComponent(env.AZURE_SPEECH_REGION)}.tts.speech.microsoft.com/cognitiveservices/v1`;
  return { name: "azure", run: (text, fetcher) => call(env, fetcher, url, {
    method: "POST",
    headers: { "Ocp-Apim-Subscription-Key": env.AZURE_SPEECH_KEY!, "Content-Type": "application/ssml+xml", "X-Microsoft-OutputFormat": "riff-24khz-16bit-mono-pcm", "User-Agent": "interviewbit-voice" },
    body: `<speak version="1.0" xml:lang="${escapeXml(env.VOICE_TTS_LANGUAGE)}"><voice name="${escapeXml(env.VOICE_TTS_AZURE_VOICE)}">${escapeXml(text)}</voice></speak>`
  }, async (response) => Buffer.from(await response.arrayBuffer())) };
}

function gemini(env: Environment, model: string): Backend | null {
  if (!env.AI_API_KEY) return null;
  const base = (env.AI_BASE_URL || "https://generativelanguage.googleapis.com").replace(/\/$/, "");
  const url = `${base}/v1beta/models/${encodeURIComponent(model)}:generateContent`;
  return { name: model, run: async (text, fetcher) => {
    const body = JSON.stringify({
      contents: [{ parts: [{ text }] }],
      generationConfig: { responseModalities: ["AUDIO"], speechConfig: { languageCode: env.VOICE_TTS_LANGUAGE, voiceConfig: { prebuiltVoiceConfig: { voiceName: env.VOICE_TTS_VOICE } } } }
    });
    let last: AiProviderError = new AiProviderError("PROVIDER_UNAVAILABLE", true);
    // A speech model now and then finishes without audio; one more try usually works. A quota or refusal will not improve.
    for (let attempt = 0; attempt < 2; attempt++) {
      try {
        return await call(env, fetcher, url, { method: "POST", headers: { "Content-Type": "application/json", "x-goog-api-key": env.AI_API_KEY! }, body }, async (response) => {
          const json = await response.json().catch(() => null) as any;
          const part = json?.candidates?.[0]?.content?.parts?.find((p: any) => p?.inlineData?.data);
          return part ? audioToWav(String(part.inlineData.mimeType ?? ""), Buffer.from(part.inlineData.data, "base64")) : null;
        });
      } catch (error) { last = error as AiProviderError; if (!last.retryable || last.code === "PROVIDER_QUOTA") throw last; }
    }
    throw last;
  } };
}

/** Groq's Orpheus accepts short lines only, so a longer one is left to the other voices. */
function groq(env: Environment): Backend | null {
  if (!env.GROQ_API_KEY) return null;
  return { name: "groq", run: (text, fetcher) => text.length > 200 ? Promise.reject(new AiProviderError("PROVIDER_REJECTED", false)) : call(env, fetcher, "https://api.groq.com/openai/v1/audio/speech", {
    method: "POST", headers: { "Content-Type": "application/json", Authorization: `Bearer ${env.GROQ_API_KEY}` },
    body: JSON.stringify({ model: env.VOICE_TTS_GROQ_MODEL, voice: env.VOICE_TTS_GROQ_VOICE, input: text, response_format: "wav" })
  }, async (response) => Buffer.from(await response.arrayBuffer())) };
}

/** The voices to try, in order. */
export function backends(env: Environment): Backend[] {
  const out: Backend[] = [];
  for (const name of env.VOICE_TTS_PROVIDERS.split(",").map((item) => item.trim().toLowerCase()).filter(Boolean)) {
    if (name === "azure") { const b = azure(env); if (b) out.push(b); }
    if (name === "groq") { const b = groq(env); if (b) out.push(b); }
    if (name === "gemini") for (const model of env.VOICE_TTS_MODELS.split(",").map((item) => item.trim()).filter(Boolean)) { const b = gemini(env, model); if (b) out.push(b); }
  }
  return out;
}

export function ttsEnabled(env: Environment) { return env.VOICE_TTS_ENABLED === "true" && backends(env).length > 0; }

const CACHE_MAX = 60;
const cache = new Map<string, { audio: Buffer; via: string }>(); // a line the interviewer says twice (a repeat, a retry) is made once

/**
 * The line as audio, from the first voice that can make it, and which one that was. A voice that fails hands over to the next at once; a voice
 * that is only slow is joined by the next after `hedgeMs`, and whichever answers first is used, so one slow provider cannot stall the interview.
 */
export async function synthesize(env: Environment, text: string, fetcher: typeof fetch = fetch, hedgeMs = 3000): Promise<{ audio: Buffer; via: string }> {
  const list = env.VOICE_TTS_ENABLED === "true" ? backends(env) : [];
  if (!list.length) throw new AiProviderError("PROVIDER_NOT_CONFIGURED", false);
  const key = `${list.map((b) => b.name).join(",")}|${env.VOICE_TTS_VOICE}|${text}`;
  const useCache = fetcher === fetch; // a test's own fetcher is never answered from the cache
  const hit = useCache ? cache.get(key) : undefined;
  if (hit) { cache.delete(key); cache.set(key, hit); return hit; }
  const made = await new Promise<{ audio: Buffer; via: string }>((resolve, reject) => {
    let next = 0, running = 0, done = false, timer: ReturnType<typeof setTimeout> | undefined;
    let last: AiProviderError = new AiProviderError("PROVIDER_UNAVAILABLE", true);
    const launch = () => {
      clearTimeout(timer);
      const backend = list[next++];
      if (!backend) return;
      running++;
      if (next < list.length) timer = setTimeout(launch, hedgeMs);
      backend.run(text, fetcher).then((audio) => { if (!done) { done = true; clearTimeout(timer); resolve({ audio, via: backend.name }); } }, (error) => {
        last = error instanceof AiProviderError ? error : new AiProviderError("PROVIDER_UNAVAILABLE", true);
        running--;
        if (done) return;
        if (next < list.length) launch(); else if (!running) { done = true; clearTimeout(timer); reject(last); }
      });
    };
    launch();
  });
  if (!useCache) return made;
  cache.set(key, made);
  if (cache.size > CACHE_MAX) cache.delete(cache.keys().next().value!);
  return made;
}
