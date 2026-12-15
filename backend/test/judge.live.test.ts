// Opt-in: real OnlineCompiler calls (six), using the harness exactly as submissions do.
import { describe, expect, it } from "vitest";
import { judge, type JudgedLanguage } from "../src/modules/execution/judge.js";
import { OnlineCompilerProvider } from "../src/modules/execution/onlinecompiler.provider.js";
import { bySlug, testsOf } from "./helpers/bank.js";

const apiKey = process.env.ONLINECOMPILER_API_KEY;
const live = process.env.ONLINECOMPILER_LIVE_TEST === "true" && Boolean(apiKey);

describe.skipIf(!live)("OnlineCompiler live judging", () => {
  const provider = new OnlineCompilerProvider({ baseUrl: process.env.ONLINECOMPILER_BASE_URL || "https://api.onlinecompiler.io", apiKey: apiKey || "", timeoutMs: 30_000 });
  const run = async (slug: string, language: JudgedLanguage, source?: string) => {
    const question = bySlug(slug);
    const result = await judge(provider, { language, sourceCode: source ?? question.referenceSolution[language], question, tests: testsOf(question) });
    console.log(slug, language, result.verdict, `${result.passed}/${result.total}`, result.verdict === "Accepted" ? "" : result.stderr.slice(-160).replace(/\s+/g, " "));
    return result.verdict;
  };

  it("matches local behaviour", async () => {
    expect(await run("two-sum", "python")).toBe("Accepted");
    expect(await run("reverse-linked-list", "javascript")).toBe("Accepted");
    expect(await run("two-sum", "javascript", "function twoSum() { return [9, 9] }")).toBe("Wrong Answer");
    expect(await run("two-sum", "python", "def twoSum(nums, target)\n    pass")).toBe("Compilation Error");
    expect(await run("two-sum", "javascript", "function twoSum() { throw new Error('boom') }")).toBe("Runtime Error");
    expect(await run("min-stack", "python")).toBe("Accepted");
  }, 120_000);
});
