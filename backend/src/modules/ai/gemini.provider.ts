export type GeminiConfig = { apiKey: string; model: string; baseUrl: string; timeoutMs: number; maxRetries: number };

export class GeminiProvider {
  constructor(private config: GeminiConfig) {}

  async generate(prompt: string): Promise<{ text: string }> {
    if (!this.config.apiKey) throw new Error("AI_API_KEY is missing");
    const model = this.config.model || "gemini-2.5-flash";
    const url = `${this.config.baseUrl.replace(/\/$/, "")}/v1beta/models/${encodeURIComponent(model)}:generateContent?key=${encodeURIComponent(this.config.apiKey)}`;

    let lastError: unknown;
    for (let attempt = 0; attempt <= this.config.maxRetries; attempt++) {
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), this.config.timeoutMs);
      try {
        const response = await fetch(url, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ contents: [{ role: "user", parts: [{ text: prompt }] }], generationConfig: { temperature: 0.2 } }),
          signal: controller.signal
        });
        const body = await response.json().catch(() => null) as any;
        if (!response.ok) throw new Error(body?.error?.message || `Gemini request failed (${response.status})`);
        const text = body?.candidates?.[0]?.content?.parts?.map((part: { text?: string }) => part.text || "").join("") || "";
        return { text };
      } catch (error) {
        lastError = error;
      } finally {
        clearTimeout(timer);
      }
    }
    throw lastError instanceof Error ? lastError : new Error("Gemini provider unavailable");
  }
}
