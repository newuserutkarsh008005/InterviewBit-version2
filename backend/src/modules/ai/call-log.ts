/*
 * A record of every AI call: which feature made it, which model, how long it took and whether it worked. Never the prompt or the answer,
 * which can hold a resume, an interview answer or source code. Wrapping a provider changes nothing for the caller: same results, same errors.
 */
import type { PrismaClient } from "../../generated/prisma/client.js";
import { AiProviderError, type AiProvider, type GenerateOptions } from "./gemini.provider.js";

export type AiFeature = "assistant" | "evaluation" | "voice.turn" | "voice.report" | "voice.tts" | "roadmap.review";

export function withCallLog(provider: AiProvider | null, prisma: Pick<PrismaClient, "aiCallLog">, feature: AiFeature): AiProvider | null {
  if (!provider) return null;
  const record = (started: number, ok: boolean, error: unknown, tokens?: { input: number | null; output: number | null }) => {
    const code = ok ? null : error instanceof AiProviderError ? error.code : "UNKNOWN";
    // Fire and forget: logging must never slow down or fail the call it describes.
    try { void Promise.resolve(prisma.aiCallLog.create({ data: { feature, model: provider.model, ok, errorCode: code, durationMs: Math.max(0, Math.round(performance.now() - started)), inputTokens: tokens?.input ?? null, outputTokens: tokens?.output ?? null } })).catch(() => undefined); } catch { /* never let logging break the call */ }
  };
  const wrapped: AiProvider = {
    get name() { return provider.name; },
    get model() { return provider.model; },
    async generate(prompt: string, options?: GenerateOptions) {
      const started = performance.now();
      try { const result = await provider.generate(prompt, options); record(started, true, null, { input: result.inputTokens, output: result.outputTokens }); return result; }
      catch (error) { record(started, false, error); throw error; }
    }
  };
  if (provider.stream) {
    // Defined only when the provider streams, because callers test for its presence.
    wrapped.stream = async function* (prompt: string, options?: GenerateOptions) {
      const started = performance.now();
      try { yield* provider.stream!(prompt, options); record(started, true, null); }
      catch (error) { record(started, false, error); throw error; }
    };
  }
  return wrapped;
}
