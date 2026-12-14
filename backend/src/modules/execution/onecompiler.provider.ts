import type { OneCompilerRawResult, SupportedLanguage } from "./types.js";

export const ONECOMPILER_LANGUAGES: Record<SupportedLanguage, { name: string; fileName: string }> = {
  c: { name: "c", fileName: "main.c" },
  cpp: { name: "cpp", fileName: "main.cpp" },
  java: { name: "java", fileName: "Main.java" },
  python: { name: "python", fileName: "main.py" },
  javascript: { name: "javascript", fileName: "main.js" }
};

export class OneCompilerProviderError extends Error {
  constructor(public code: string, message: string, public statusCode = 502) {
    super(message);
  }
}

export type OneCompilerConfig = {
  baseUrl: string;
  apiKey: string;
  timeoutMs: number;
};

export class OneCompilerProvider {
  constructor(private config: OneCompilerConfig) {}

  async verifySupportedLanguages(): Promise<SupportedLanguage[]> {
    if (!this.config.apiKey) throw new OneCompilerProviderError("ONECOMPILER_KEY_MISSING", "ONECOMPILER_API_KEY is missing", 503);
    const response = await this.request("/api/v1/languages", undefined, "GET");
    if (!Array.isArray(response)) throw new OneCompilerProviderError("ONECOMPILER_LANGUAGE_LIST_INVALID", "Could not parse the supported language list", 502);
    const supported = new Set(response.map((item) => typeof item === "string" ? item : item?.name).filter(Boolean));
    return (Object.keys(ONECOMPILER_LANGUAGES) as SupportedLanguage[]).filter((language) => supported.has(language));
  }

  async run(options: {
    language: SupportedLanguage;
    sourceCode: string;
    stdin: string | string[];
  }): Promise<OneCompilerRawResult[]> {
    const language = ONECOMPILER_LANGUAGES[options.language];
    if (!language) throw new OneCompilerProviderError("UNSUPPORTED_LANGUAGE", `Unsupported language: ${options.language}`, 400);
    if (!this.config.apiKey) throw new OneCompilerProviderError("ONECOMPILER_KEY_MISSING", "ONECOMPILER_API_KEY is missing", 503);

    const body = {
      language: language.name,
      stdin: options.stdin,
      files: [{ name: language.fileName, content: options.sourceCode }]
    };

    const response = await this.request("/v1/run", body, "POST");
    if (Array.isArray(response)) {
      return response as OneCompilerRawResult[];
    }
    return [response as OneCompilerRawResult];
  }

  private async request(path: string, body: unknown | undefined, method: "GET" | "POST") {
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), this.config.timeoutMs);
    try {
      const response = await fetch(`${this.config.baseUrl.replace(/\/$/, "")}${path}`, {
        method,
        headers: {
          "Content-Type": "application/json",
          "X-API-Key": this.config.apiKey
        },
        body: body === undefined ? undefined : JSON.stringify(body),
        signal: controller.signal
      });

      let payload: unknown;
      try { payload = await response.json(); } catch {
        throw new OneCompilerProviderError("ONECOMPILER_INVALID_RESPONSE", "OneCompiler returned a non-JSON response", 502);
      }

      if (!response.ok) {
        if (response.status === 401 || response.status === 403) {
          throw new OneCompilerProviderError("ONECOMPILER_INVALID_KEY", "OneCompiler rejected the API key", 502);
        }
        if (response.status === 429) {
          throw new OneCompilerProviderError("ONECOMPILER_QUOTA_EXCEEDED", "OneCompiler API quota or rate limit exceeded", 429);
        }
        throw new OneCompilerProviderError("ONECOMPILER_REQUEST_FAILED", "OneCompiler request failed", 502);
      }

      const single = payload as Partial<OneCompilerRawResult>;
      if (!Array.isArray(payload) && single.status === "failed") {
        const error = String(single.error || "OneCompiler request failed");
        if (/quota|rate limit/i.test(error)) throw new OneCompilerProviderError("ONECOMPILER_QUOTA_EXCEEDED", error, 429);
        if (/invalid access_token|api key|access_token/i.test(error)) throw new OneCompilerProviderError("ONECOMPILER_INVALID_KEY", error, 502);
        throw new OneCompilerProviderError("ONECOMPILER_REQUEST_FAILED", error, 502);
      }

      return payload;
    } catch (error) {
      if (error instanceof OneCompilerProviderError) throw error;
      if (error instanceof Error && error.name === "AbortError") {
        throw new OneCompilerProviderError("ONECOMPILER_TIMEOUT", "OneCompiler request timed out", 504);
      }
      throw new OneCompilerProviderError("ONECOMPILER_UNAVAILABLE", "Could not reach OneCompiler", 502);
    } finally {
      clearTimeout(timeout);
    }
  }
}
