import type { Environment } from "../../config/environment.js";

export type GeminiConfig = { apiKey: string; model: string; baseUrl: string; timeoutMs: number; maxRetries: number };
export type GenerateOptions = { json?: boolean; maxOutputTokens?: number };
export type GenerateResult = { text: string; inputTokens: number | null; outputTokens: number | null };

/** What the AI services need from a provider. Tests supply their own implementation; nothing else in the code names a vendor. */
export interface AiProvider {
  readonly name: string;
  readonly model: string;
  generate(prompt: string, options?: GenerateOptions): Promise<GenerateResult>;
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
}

/** The configured provider, or null when AI is switched off, has no key, or names a vendor this build does not implement. */
export function createAiProvider(env: Environment, overrides: { timeoutMs?: number; maxRetries?: number } = {}): AiProvider | null {
  if (env.AI_PROVIDER !== "gemini" || !env.AI_API_KEY) return null;
  return new GeminiProvider({
    apiKey: env.AI_API_KEY,
    model: env.AI_MODEL || "gemini-2.5-flash",
    baseUrl: env.AI_BASE_URL || "https://generativelanguage.googleapis.com",
    timeoutMs: overrides.timeoutMs ?? env.AI_REQUEST_TIMEOUT,
    maxRetries: overrides.maxRetries ?? env.AI_MAX_RETRIES
  });
}
