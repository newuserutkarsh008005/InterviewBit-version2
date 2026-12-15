import { afterEach, describe, expect, it, vi } from "vitest";
import { buildContext, CONTEXT_LIMIT, debugKind, describeRun, effectiveScope, HINT_LEVELS, hintAsk, isFailure, nextHintLevel, numbered, scopeLabel, SOLUTION_LEVEL, splitFences } from "./prompts.ts";
import { clearThreads, hintsGiven, hintText, parseThread, serializeThread, threadKey, type Message } from "./thread.ts";

const problem = { title: "Two Sum", statement: "Return indices.", constraints: ["n <= 100"] };
const base = { problem, code: "a = 1\nb = 2", language: "python", selection: null, scope: "file" as const, run: null };

describe("assistant context", () => {
  it("numbers lines so the model can point at them", () => {
    expect(numbered("x\ny", 9)).toBe("  9 | x\n 10 | y");
  });
  it("sends the problem, the file and nothing else by default", () => {
    const c = buildContext(base);
    expect(c).toContain("Problem: Two Sum");
    expect(c).toContain("Constraints: n <= 100");
    expect(c).toContain("python code:\n  1 | a = 1\n  2 | b = 2");
    expect(c).not.toContain("Last run");
  });
  it("uses only the selection when the scope is the selection, and says which lines", () => {
    const c = buildContext({ ...base, scope: "selection", selection: { text: "b = 2", startLine: 2, endLine: 2 } });
    expect(c).toContain("Selected code (lines 2-2 of the python file):\n  2 | b = 2");
    expect(c).not.toContain("a = 1");
  });
  it("leaves the code out when the question is about the problem only", () => {
    expect(buildContext({ ...base, scope: "problem" })).not.toContain("a = 1");
  });
  it("never exceeds the server's limit, trimming the code and keeping the problem and the last run", () => {
    const big = buildContext({ ...base, code: "x = 1\n".repeat(5000), run: { verdict: "WRONG_ANSWER", passedTests: 0, totalTests: 2, stderr: "E".repeat(9000) } });
    expect(big.length).toBeLessThanOrEqual(CONTEXT_LIMIT);
    expect(big).toContain("Problem: Two Sum");
    expect(big).toContain("Last run: WRONG_ANSWER, 0 of 2 tests passed");
    expect(big).toContain("more characters left out");
  });
  it("describes a run as facts only", () => {
    expect(describeRun(null)).toBe("");
    expect(describeRun({ verdict: "ACCEPTED", passedTests: 3, totalTests: 3 })).toBe("Last run: ACCEPTED, 3 of 3 tests passed");
    expect(describeRun({ verdict: "RUNTIME_ERROR", exception: "ZeroDivisionError" })).toContain("Error output:\nZeroDivisionError");
  });
  it("picks the debug kind from what the last run reported", () => {
    expect(debugKind({ verdict: "WRONG_ANSWER" })).toBe("wrong-answer");
    expect(debugKind({ status: "COMPILATION_ERROR" })).toBe("compiler");
    expect(debugKind({ verdict: "RUNTIME_ERROR", compileOutput: "bad" })).toBe("compiler");
    expect(debugKind({ verdict: "TIME_LIMIT_EXCEEDED" })).toBe("runtime");
    expect(debugKind(null)).toBe("runtime");
    expect([isFailure(null), isFailure({ verdict: "ACCEPTED" }), isFailure({ verdict: "WRONG_ANSWER" })]).toEqual([false, false, true]);
  });
  it("falls back to the file when nothing is selected", () => {
    expect(effectiveScope("selection", null)).toBe("file");
    expect(effectiveScope("selection", { text: "x" })).toBe("selection");
    expect(effectiveScope("problem", null)).toBe("problem");
    expect(scopeLabel("selection", { startLine: 3, endLine: 5 })).toBe("Selected code, lines 3-5");
  });
});

describe("progressive hints", () => {
  it("unlocks one level at a time and stops at the worked solution", () => {
    expect(nextHintLevel([])).toBe(1);
    expect(nextHintLevel([1])).toBe(2);
    expect(nextHintLevel([1, 2, 3])).toBe(SOLUTION_LEVEL);
    expect(nextHintLevel([1, 2, 3, 4])).toBe(SOLUTION_LEVEL);
  });
  it("asks the first three levels not to include code, and only the last to include a solution", () => {
    for (const level of [1, 2, 3]) expect(hintAsk(level)).toMatch(/Do not (name the algorithm, do not give code|give code|write code)/);
    expect(hintAsk(1)).toContain("Do not name the algorithm");
    expect(hintAsk(SOLUTION_LEVEL)).toContain("complete, commented worked solution");
    expect(HINT_LEVELS.map((h) => h.level)).toEqual([1, 2, 3, 4]);
    expect(() => hintAsk(9)).toThrow();
  });
});

describe("assistant replies", () => {
  it("splits fenced code from prose without losing text", () => {
    const parts = splitFences("Use two pointers.\n```python\nprint(1)\n```\nDone.");
    expect(parts).toEqual([{ kind: "text", text: "Use two pointers.\n" }, { kind: "code", text: "print(1)", lang: "python" }, { kind: "text", text: "\nDone." }]);
    expect(splitFences("plain")).toEqual([{ kind: "text", text: "plain" }]);
    expect(splitFences("```\nunfinished")).toEqual([{ kind: "code", text: "unfinished", lang: undefined }]);
    expect(splitFences("")).toEqual([]);
  });
  it("leaves markup as text, since the panel renders it through React", () => {
    expect(splitFences("<img src=x onerror=alert(1)>")).toEqual([{ kind: "text", text: "<img src=x onerror=alert(1)>" }]);
  });
});

describe("conversation storage", () => {
  const msg = (over: Partial<Message>): Message => ({ id: String(Math.random()), role: "assistant", mode: "hint", text: "t", at: 1, ...over });
  it("keeps replies, drops errors, and keeps hint levels", () => {
    const thread = { messages: [msg({ level: 1, text: "first" }), msg({ role: "error", mode: "ask" }), msg({ role: "user", mode: "ask" })] };
    const back = parseThread(serializeThread(thread));
    expect(back.messages.map((m) => m.role)).toEqual(["assistant", "user"]);
    expect(hintsGiven(back)).toEqual([1]);
  });
  it("builds the earlier-hints text only from lower levels", () => {
    const t = { messages: [msg({ level: 1, text: "a" }), msg({ level: 2, text: "b" }), msg({ level: 3, text: "c" })] };
    expect(hintText(t, 3)).toBe("Hint 1: a\n\nHint 2: b");
    expect(hintText(t, 1)).toBe("");
  });
  it("survives corrupt storage and caps what it keeps", () => {
    expect(parseThread("{nope")).toEqual({ messages: [] });
    expect(parseThread(null)).toEqual({ messages: [] });
    expect(parseThread(JSON.stringify({ messages: [{ id: 1 }, null, "x"] }))).toEqual({ messages: [] });
    const many = { messages: Array.from({ length: 80 }, (_, i) => msg({ id: `m${i}`, text: "x".repeat(20000) })) };
    const back = parseThread(serializeThread(many));
    expect(back.messages).toHaveLength(30);
    expect(back.messages[0]!.text.length).toBeLessThanOrEqual(12000);
  });
  it("keys conversations per user and problem, and clears only one user's", () => {
    expect(threadKey("u1", "two-sum")).not.toBe(threadKey("u2", "two-sum"));
    const store = new Map<string, string>([[threadKey("u1", "a"), "x"], [threadKey("u1", "b"), "x"], [threadKey("u2", "a"), "x"], ["other", "x"]]);
    vi.stubGlobal("localStorage", { getItem: (k: string) => store.get(k) ?? null, removeItem: (k: string) => void store.delete(k), setItem: () => {}, get length() { return store.size; }, key: (i: number) => [...store.keys()][i] ?? null, clear: () => store.clear() });
    // Object.keys(localStorage) is how the module enumerates; mirror it
    for (const k of store.keys()) (globalThis.localStorage as any)[k] = "x";
    clearThreads("u1");
    expect([...store.keys()].sort()).toEqual(["other", threadKey("u2", "a")].sort());
  });
});
afterEach(() => vi.unstubAllGlobals());
