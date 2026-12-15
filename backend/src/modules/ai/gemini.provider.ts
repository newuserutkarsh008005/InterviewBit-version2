import type { Environment } from "../../config/environment.js";

export type GeminiConfig = { apiKey: string; model: string; baseUrl: string; timeoutMs: number; maxRetries: number; /** Streaming only: when no text has come after this many ms, ask a second time and use whichever answers first. 0 = never. */ hedgeMs?: number };
export type GenerateOptions = { json?: boolean; maxOutputTokens?: number };
export type GenerateResult = { text: string; inputTokens: number | null; outputTokens: number | null };

/** What the AI services need from a provider. Tests supply their own implementation; nothing else in the code names a vendor. */
export interface AiProvider {
  readonly name: string;
  readonly model: string;
  generate(prompt: string, options?: GenerateOptions): Promise<GenerateResult>;
  /** Optional: the answer as it is written, in pieces. Stopping the iteration early abandons the request. */
  stream?(prompt: string, options?: GenerateOptions): AsyncGenerator<string, void, void>;
}

/**
 * A provider failure with a short stable code. The message is deliberately generic: a provider's own error text can echo request
 * content or account details, so it is never stored, logged by this code or returned to anyone.
 */
export class AiProviderError extends Error {
  constructor(readonly code: "PROVIDER_NOT_CONFIGURED" | "PROVIDER_QUOTA" | "PROVIDER_REJECTED" | "PROVIDER_UNAVAILABLE" | "PROVIDER_TIMEOUT", readonly retryable: boolean) {
    super(code);
  }
}

export class GeminiProvider implements AiProvider {
  readonly name = "gemini";
  constructor(private config: GeminiConfig) {}
  get model() { return this.config.model || "gemini-2.5-flash"; }

  async generate(prompt: string, options: GenerateOptions = {}): Promise<GenerateResult> {
    if (!this.config.apiKey) throw new AiProviderError("PROVIDER_NOT_CONFIGURED", false);
    // The key travels in a header, never in the URL, so it cannot end up in a logged address or an error message.
    const url = `${this.config.baseUrl.replace(/\/$/, "")}/v1beta/models/${encodeURIComponent(this.model)}:generateContent`;
    const generationConfig: Record<string, unknown> = { temperature: 0.2 };
    if (options.json) generationConfig.responseMimeType = "application/json";
    if (options.maxOutputTokens) generationConfig.maxOutputTokens = options.maxOutputTokens;

    let last: AiProviderError = new AiProviderError("PROVIDER_UNAVAILABLE", true);
    for (let attempt = 0; attempt <= this.config.maxRetries; attempt++) {
      if (attempt > 0) await new Promise((resolve) => setTimeout(resolve, Math.min(4000, 500 * 2 ** attempt)));
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), this.config.timeoutMs);
      try {
        const response = await fetch(url, {
          method: "POST",
          headers: { "Content-Type": "application/json", "x-goog-api-key": this.config.apiKey },
          body: JSON.stringify({ contents: [{ role: "user", parts: [{ text: prompt }] }], generationConfig }),
          signal: controller.signal
        });
        if (response.status === 429) { last = new AiProviderError("PROVIDER_QUOTA", true); continue; }
        if (response.status >= 500) { last = new AiProviderError("PROVIDER_UNAVAILABLE", true); continue; }
        // Any other refusal (bad key, bad request, blocked content) will not succeed on a retry.
        if (!response.ok) throw new AiProviderError("PROVIDER_REJECTED", false);
        const body = await response.json().catch(() => null) as any;
        const text = body?.candidates?.[0]?.content?.parts?.map((part: { text?: string }) => part.text || "").join("") || "";
        const usage = body?.usageMetadata;
        return {
          text,
          inputTokens: Number.isInteger(usage?.promptTokenCount) ? usage.promptTokenCount : null,
          outputTokens: Number.isInteger(usage?.candidatesTokenCount) ? usage.candidatesTokenCount : null
        };
      } catch (error) {
        if (error instanceof AiProviderError) throw error;
        last = new AiProviderError(controller.signal.aborted ? "PROVIDER_TIMEOUT" : "PROVIDER_UNAVAILABLE", true);
      } finally {
        clearTimeout(timer);
      }
    }
    throw last;
  }

  async *stream(prompt: string, options: GenerateOptions = {}): AsyncGenerator<string, void, void> {
    const hedgeMs = this.config.hedgeMs ?? 0;
    if (!hedgeMs) { yield* this.single(prompt, options); return; }
    // The provider's slowest answers are many times its usual one, so a second request after a short wait cuts the long tail.
    const stops = [new AbortController(), new AbortController()];
    const runs = [this.single(prompt, options, stops[0]!.signal), this.single(prompt, options, stops[1]!.signal)];
    type First = { index: number; result: IteratorResult<string, void> } | { index: number; error: unknown };
    const pull = (index: number): Promise<First> => runs[index]!.next().then((result) => ({ index, result }), (error) => ({ index, error }));
    const pending: Array<Promise<First> | null> = [pull(0), null];
    const timer = new Promise<null>((resolve) => setTimeout(() => resolve(null), hedgeMs));
    let winner = -1;
    let first: IteratorResult<string, void> | null = null;
    let lastError: unknown = null;
    try {
      let hedged = false;
      while (winner < 0) {
        const live = pending.filter((p): p is Promise<First> => p !== null);
        if (!live.length) throw lastError;
        const got = await Promise.race(hedged ? live : [...live, timer]);
        if (got === null) { hedged = true; pending[1] = pull(1); continue; }
        pending[got.index] = null;
        if ("error" in got) { lastError = got.error; if (!hedged) { hedged = true; pending[1] = pull(1); } continue; }
        winner = got.index; first = got.result;
      }
      for (let i = 0; i < 2; i++) if (i !== winner) stops[i]!.abort();
      if (first!.done) return;
      yield first!.value;
      yield* { [Symbol.asyncIterator]: () => runs[winner]! } as AsyncIterable<string>;
    } finally {
      stops.forEach((stop) => stop.abort());
      await Promise.all(runs.map((run) => run.return(undefined).catch(() => undefined)));
    }
  }

  private async *single(prompt: string, options: GenerateOptions, outer?: AbortSignal): AsyncGenerator<string, void, void> {
    if (!this.config.apiKey) throw new AiProviderError("PROVIDER_NOT_CONFIGURED", false);
    const url = `${this.config.baseUrl.replace(/\/$/, "")}/v1beta/models/${encodeURIComponent(this.model)}:streamGenerateContent?alt=sse`;
    const generationConfig: Record<string, unknown> = { temperature: 0.2 };
    if (options.json) generationConfig.responseMimeType = "application/json";
    if (options.maxOutputTokens) generationConfig.maxOutputTokens = options.maxOutputTokens;
    const controller = new AbortController();
    outer?.addEventListener("abort", () => controller.abort(), { once: true });
    const timer = setTimeout(() => controller.abort(), this.config.timeoutMs);
    try {
      let response: Response | null = null;
      // One quick second try for a busy or briefly unavailable provider, and only before any text has been received.
      for (let attempt = 0; attempt < 2 && !response; attempt++) {
        try {
          const r = await fetch(url, {
            method: "POST", signal: controller.signal,
            headers: { "Content-Type": "application/json", "x-goog-api-key": this.config.apiKey },
            body: JSON.stringify({ contents: [{ role: "user", parts: [{ text: prompt }] }], generationConfig })
          });
          if (r.status === 429 || r.status >= 500) { if (attempt === 1) throw new AiProviderError(r.status === 429 ? "PROVIDER_QUOTA" : "PROVIDER_UNAVAILABLE", true); await new Promise((resolve) => setTimeout(resolve, 300)); continue; }
          if (!r.ok || !r.body) throw new AiProviderError("PROVIDER_REJECTED", false);
          response = r;
        } catch (error) {
          if (error instanceof AiProviderError) throw error;
          throw new AiProviderError(controller.signal.aborted ? "PROVIDER_TIMEOUT" : "PROVIDER_UNAVAILABLE", true);
        }
      }
      const reader = response!.body!.getReader();
      const decoder = new TextDecoder();
      let buffer = "";
      try {
        for (;;) {
          const { done, value } = await reader.read();
          if (done) break;
          buffer += decoder.decode(value, { stream: true });
          let end: number;
          while ((end = buffer.indexOf("\n")) >= 0) {
            const line = buffer.slice(0, end).trim();
            buffer = buffer.slice(end + 1);
            if (!line.startsWith("data:")) continue;
            let body: any;
            try { body = JSON.parse(line.slice(5)); } catch { continue; }
            const text = body?.candidates?.[0]?.content?.parts?.map((part: { text?: string }) => part.text || "").join("") || "";
            if (text) yield text;
          }
        }
      } catch (error) {
        if (error instanceof AiProviderError) throw error;
        throw new AiProviderError(controller.signal.aborted ? "PROVIDER_TIMEOUT" : "PROVIDER_UNAVAILABLE", true);
      } finally {
        void reader.cancel().catch(() => undefined);
      }
    } finally {
      clearTimeout(timer);
      controller.abort(); // also ends the request when the caller stopped reading early
    }
  }
}

/** The configured provider, or null when AI is switched off, has no key, or names a vendor this build does not implement. */
export function createAiProvider(env: Environment, overrides: { timeoutMs?: number; maxRetries?: number; hedgeMs?: number } = {}): AiProvider | null {
  if (env.AI_PROVIDER !== "gemini" || !env.AI_API_KEY) return null;
  return new GeminiProvider({
    apiKey: env.AI_API_KEY,
    model: env.AI_MODEL || "gemini-2.5-flash",
    baseUrl: env.AI_BASE_URL || "https://generativelanguage.googleapis.com",
    timeoutMs: overrides.timeoutMs ?? env.AI_REQUEST_TIMEOUT,
    maxRetries: overrides.maxRetries ?? env.AI_MAX_RETRIES,
    hedgeMs: overrides.hedgeMs
  });
}
