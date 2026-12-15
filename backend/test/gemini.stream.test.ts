import { afterEach, describe, expect, it, vi } from "vitest";
import { GeminiProvider } from "../src/modules/ai/gemini.provider.js";

const config = { apiKey: "k", model: "m", baseUrl: "https://example.test", timeoutMs: 2000, maxRetries: 0 };
const event = (text: string) => `data: ${JSON.stringify({ candidates: [{ content: { parts: [{ text }] } }] })}\n\n`;
const body = (...texts: string[]) => new Response(new ReadableStream({ start(c) { texts.forEach((t) => c.enqueue(new TextEncoder().encode(event(t)))); c.close(); } }), { status: 200 });
const wait = (ms: number, signal: AbortSignal | undefined) => new Promise<void>((resolve, reject) => { const t = setTimeout(resolve, ms); signal?.addEventListener("abort", () => { clearTimeout(t); reject(new Error("aborted")); }); });
afterEach(() => vi.unstubAllGlobals());

const collect = async (p: GeminiProvider) => { const out: string[] = []; for await (const c of p.stream("hi")) out.push(c); return out; };

describe("GeminiProvider.stream", () => {
  it("yields the pieces in order and sends the key in a header", async () => {
    const fetchMock = vi.fn(async () => body("a", "b", "c"));
    vi.stubGlobal("fetch", fetchMock);
    expect(await collect(new GeminiProvider(config))).toEqual(["a", "b", "c"]);
    const [url, init] = fetchMock.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toContain(":streamGenerateContent?alt=sse"); expect(url).not.toContain("key=");
    expect((init.headers as Record<string, string>)["x-goog-api-key"]).toBe("k");
  });
  it("asks a second time when the first is slow, and uses whichever answers first", async () => {
    let calls = 0;
    vi.stubGlobal("fetch", vi.fn(async (_url: string, init: RequestInit) => {
      const mine = ++calls;
      if (mine === 1) { await wait(1500, init.signal as AbortSignal); return body("slow"); }
      return body("fast");
    }));
    const started = Date.now();
    expect(await collect(new GeminiProvider({ ...config, hedgeMs: 50 }))).toEqual(["fast"]);
    expect(calls).toBe(2);
    expect(Date.now() - started).toBeLessThan(1000);
  });
  it("makes one request when the first answers in time", async () => {
    const fetchMock = vi.fn(async () => body("only"));
    vi.stubGlobal("fetch", fetchMock);
    expect(await collect(new GeminiProvider({ ...config, hedgeMs: 500 }))).toEqual(["only"]);
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });
  it("fails with a stable code, not the provider's text, when both attempts fail", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => new Response("secret detail", { status: 400 })));
    await expect(collect(new GeminiProvider({ ...config, hedgeMs: 20 }))).rejects.toMatchObject({ code: "PROVIDER_REJECTED", message: "PROVIDER_REJECTED" });
  });
});
