import { afterEach, describe, expect, it, vi } from "vitest";
import { AiProviderError, GeminiProvider, createAiProvider } from "../src/modules/ai/gemini.provider.js";
import { loadEnvironment } from "../src/config/environment.js";

const config = { apiKey: "SECRET-KEY-123", model: "m", baseUrl: "https://example.test/", timeoutMs: 1000, maxRetries: 2 };
const reply = (status: number, body: unknown = {}) => ({ ok: status >= 200 && status < 300, status, json: async () => body }) as Response;
afterEach(() => vi.unstubAllGlobals());

describe("GeminiProvider", () => {
  it("sends the key in a header, never in the address, and asks for JSON", async () => {
    const fetchMock = vi.fn(async () => reply(200, { candidates: [{ content: { parts: [{ text: "{}" }] } }], usageMetadata: { promptTokenCount: 7, candidatesTokenCount: 3 } }));
    vi.stubGlobal("fetch", fetchMock);
    const result = await new GeminiProvider(config).generate("hello", { json: true });
    expect(result).toEqual({ text: "{}", inputTokens: 7, outputTokens: 3 });
    const [url, init] = fetchMock.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toBe("https://example.test/v1beta/models/m:generateContent");
    expect(url).not.toContain("SECRET-KEY-123");
    expect((init.headers as Record<string, string>)["x-goog-api-key"]).toBe("SECRET-KEY-123");
    expect(JSON.parse(init.body as string).generationConfig.responseMimeType).toBe("application/json");
  });

  it("does not retry a refusal, and never puts the provider's message or the key in the error", async () => {
    const fetchMock = vi.fn(async () => reply(400, { error: { message: "API key SECRET-KEY-123 is invalid; prompt was: hello" } }));
    vi.stubGlobal("fetch", fetchMock);
    const error = await new GeminiProvider(config).generate("hello").catch((e) => e);
    expect(error).toBeInstanceOf(AiProviderError);
    expect(error).toMatchObject({ code: "PROVIDER_REJECTED", retryable: false });
    expect(`${error.message}${error.stack}`).not.toMatch(/SECRET-KEY|hello/);
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it("retries quota and server errors up to the limit, then reports a retryable failure", async () => {
    vi.useFakeTimers();
    const fetchMock = vi.fn(async () => reply(429));
    vi.stubGlobal("fetch", fetchMock);
    const pending = new GeminiProvider(config).generate("x").catch((e) => e);
    await vi.runAllTimersAsync();
    const error = await pending;
    vi.useRealTimers();
    expect(error).toMatchObject({ code: "PROVIDER_QUOTA", retryable: true });
    expect(fetchMock).toHaveBeenCalledTimes(3);
  });

  it("reports a missing key without calling out", async () => {
    const fetchMock = vi.fn();
    vi.stubGlobal("fetch", fetchMock);
    await expect(new GeminiProvider({ ...config, apiKey: "" }).generate("x")).rejects.toMatchObject({ code: "PROVIDER_NOT_CONFIGURED" });
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("is created only for gemini with a key", () => {
    const env = (extra: Record<string, string>) => loadEnvironment({ NODE_ENV: "test", DATABASE_URL: "postgresql://x@127.0.0.1/x", JWT_ACCESS_SECRET: "a", CSRF_SECRET: "b", ...extra });
    expect(createAiProvider(env({}))).toBeNull();
    expect(createAiProvider(env({ AI_PROVIDER: "gemini" }))).toBeNull();
    expect(createAiProvider(env({ AI_PROVIDER: "gemini", AI_API_KEY: "k" }))?.name).toBe("gemini");
    expect(createAiProvider(env({ AI_PROVIDER: "openai-compatible", AI_API_KEY: "k" }))).toBeNull();
  });

  it("takes its timeout and retry count from the caller when given, so background jobs can wait longer and retry as jobs", async () => {
    const env = loadEnvironment({ NODE_ENV: "test", DATABASE_URL: "postgresql://x@127.0.0.1/x", JWT_ACCESS_SECRET: "a", CSRF_SECRET: "b", AI_PROVIDER: "gemini", AI_API_KEY: "k", AI_MAX_RETRIES: "2" });
    const fetchMock = vi.fn(async () => reply(503));
    vi.stubGlobal("fetch", fetchMock);
    const provider = createAiProvider(env, { timeoutMs: 5000, maxRetries: 0 })!;
    await expect(provider.generate("x")).rejects.toMatchObject({ code: "PROVIDER_UNAVAILABLE", retryable: true });
    expect(fetchMock).toHaveBeenCalledTimes(1); // no retries inside the call
  });
});
