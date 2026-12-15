// The question-bank cache: shared while fresh, and never stale after a change, an invalidation, a failure or a transaction.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { activeQuestions, findActive, invalidateQuestionCache, questionCache, readQuestions } from "../src/modules/questions/bank.js";

const row = (slug: string, title = slug) => ({
  id: slug, slug, title, difficulty: "EASY", status: "PUBLISHED", rating: 1000, topic: { slug: "arrays", name: "Arrays" }, Subtopic: { slug: "s", name: "S" }, Pattern: { slug: "p", name: "P" },
  testCases: [{ position: 1, category: "NORMAL", isHidden: false, args: [[1, 2]], expected: 3 }], companies: [], constraints: "[]"
});

function database(rows: () => unknown[], opts: { transaction?: boolean } = {}) {
  const calls: object[] = [];
  const findMany = vi.fn(async (args: { where: object }) => { calls.push(args.where); return rows(); });
  const db: any = { question: { findMany } };
  if (opts.transaction !== false) db.$transaction = async () => undefined; // a real client has this; an open transaction does not
  return { db, calls, findMany };
}

beforeEach(() => { vi.useFakeTimers(); questionCache.ttlMs = 30_000; invalidateQuestionCache(); });
afterEach(() => { vi.useRealTimers(); questionCache.ttlMs = 0; });

describe("question cache", () => {
  it("reads the database once for repeated and simultaneous requests", async () => {
    const { db, findMany } = database(() => [row("a"), row("b")]);
    const [one, two] = await Promise.all([activeQuestions(db), activeQuestions(db)]);
    await activeQuestions(db); await readQuestions(db);
    expect(one.map((q: any) => q.slug)).toEqual(["a", "b"]); expect(two).toEqual(one);
    expect(findMany).toHaveBeenCalledTimes(2); // one for the published list, one for the whole bank
  });
  it("keeps different filters apart", async () => {
    const { db, calls } = database(() => [row("a")]);
    await activeQuestions(db, { difficulty: "EASY" }); await activeQuestions(db, { difficulty: "HARD" }); await activeQuestions(db, { difficulty: "EASY" });
    expect(calls).toHaveLength(2);
  });
  it("shows a change straight after an invalidation", async () => {
    let title = "Old"; const { db, findMany } = database(() => [row("a", title)]);
    expect((await findActive(db, "a"))!.title).toBe("Old");
    title = "New"; expect((await findActive(db, "a"))!.title).toBe("Old"); // still inside the window, as designed
    invalidateQuestionCache(); expect((await findActive(db, "a"))!.title).toBe("New"); expect(findMany).toHaveBeenCalledTimes(2);
  });
  it("shows a change made elsewhere once the window ends", async () => {
    let title = "Old"; const { db } = database(() => [row("a", title)]);
    await findActive(db, "a"); title = "New"; vi.advanceTimersByTime(29_999); expect((await findActive(db, "a"))!.title).toBe("Old");
    vi.advanceTimersByTime(2); expect((await findActive(db, "a"))!.title).toBe("New");
  });
  it("never stores a read that started before an invalidation", async () => {
    let release!: () => void; let title = "Before"; const gate = new Promise<void>((resolve) => { release = resolve; });
    const findMany = vi.fn(async () => { const seen = title; await gate; return [row("a", seen)]; });
    const db: any = { question: { findMany }, $transaction: async () => undefined };
    const early = findActive(db, "a"); await Promise.resolve();
    title = "After"; invalidateQuestionCache(); release(); await early; // the slow read finishes after the change
    expect((await findActive(db, "a"))!.title).toBe("After"); expect(findMany).toHaveBeenCalledTimes(2);
  });
  it("does not keep a failed read", async () => {
    let fail = true; const findMany = vi.fn(async () => { if (fail) throw new Error("db down"); return [row("a")]; });
    const db: any = { question: { findMany }, $transaction: async () => undefined };
    await expect(findActive(db, "a")).rejects.toThrow("db down"); fail = false;
    expect((await findActive(db, "a"))!.slug).toBe("a"); expect(findMany).toHaveBeenCalledTimes(2);
  });
  it("always reads the database inside a transaction", async () => {
    let title = "Old"; const { db, findMany } = database(() => [row("a", title)], { transaction: false });
    await findActive(db, "a"); title = "Uncommitted"; expect((await findActive(db, "a"))!.title).toBe("Uncommitted"); expect(findMany).toHaveBeenCalledTimes(2);
  });
  it("is off when the window is zero", async () => {
    questionCache.ttlMs = 0; const { db, findMany } = database(() => [row("a")]); await findActive(db, "a"); await findActive(db, "a"); expect(findMany).toHaveBeenCalledTimes(2);
  });
  it("gives each caller its own copy", async () => {
    const { db } = database(() => [row("a")]);
    const first = (await activeQuestions(db))[0] as any; first.title = "Changed"; first.testCases[0].args.push(99);
    const second = (await activeQuestions(db))[0] as any; expect(second.title).toBe("a"); expect(second.testCases[0].args).toEqual([[1, 2]]);
  });
  it("keeps separate clients apart", async () => {
    const a = database(() => [row("a")]); const b = database(() => [row("b")]);
    expect((await findActive(a.db, "a"))!.slug).toBe("a"); expect((await findActive(b.db, "b"))!.slug).toBe("b"); expect(a.findMany).toHaveBeenCalledTimes(1); expect(b.findMany).toHaveBeenCalledTimes(1);
  });
});
