import { describe, expect, it } from "vitest";
import fs from "node:fs";
import { afterJump, afterPass, applyTick, COOLDOWN_MS, mark, pickQuestions, retryAt, statusOf, topicProgress, type BankQuestion } from "../src/modules/roadmaps/logic.js";
import { readRoadmap } from "../src/modules/roadmaps/load.js";
import { lengthTell } from "../src/modules/roadmaps/logic.js";

const q = (id: string, stageId: string, answer = 0): BankQuestion => ({ id, stageId, prompt: id, options: ["a", "b", "c"], answer, explanation: "" });
const stages = [1, 2, 3, 4].map((position) => ({ id: `s${position}`, position }));

describe("which stages are open", () => {
  it("opens only the first stage until progress says otherwise", () => {
    expect(statusOf(1, undefined)).toBe("open");
    expect(statusOf(2, undefined)).toBe("locked");
    expect(statusOf(2, "PASSED")).toBe("passed");
    expect(statusOf(3, "SKIPPED")).toBe("skipped");
  });
  it("opens the next stage after a pass, and leaves one that already has progress alone", () => {
    expect(afterPass(stages, new Map(), "s1")).toEqual({ pass: "s1", open: "s2" });
    expect(afterPass(stages, new Map([["s2", "SKIPPED"]]), "s1").open).toBeNull();
    expect(afterPass(stages, new Map(), "s4").open).toBeNull();
  });
  it("skips every earlier stage that is not passed when jumping, and opens the target", () => {
    expect(afterJump(stages, new Map([["s1", "PASSED"]]), "s4")).toEqual({ skip: ["s2", "s3"], open: "s4" });
    expect(afterJump(stages, new Map(), "s1").skip).toEqual([]);
  });
});

describe("test questions", () => {
  it("takes at most the size, never repeats, and stays inside one bank for a stage test", () => {
    const bank = Array.from({ length: 20 }, (_, i) => q(`a${i}`, "s1"));
    const picked = pickQuestions([bank], 10);
    expect(picked).toHaveLength(10);
    expect(new Set(picked.map((x) => x.id)).size).toBe(10);
    expect(pickQuestions([bank.slice(0, 3)], 10)).toHaveLength(3);
  });
  it("draws from every skipped stage in turn", () => {
    const banks = ["s1", "s2", "s3"].map((s) => Array.from({ length: 10 }, (_, i) => q(`${s}-${i}`, s)));
    const picked = pickQuestions(banks, 6);
    for (const s of ["s1", "s2", "s3"]) expect(picked.filter((x) => x.stageId === s)).toHaveLength(2);
  });
  it("gives a different mix on another try", () => {
    const bank = Array.from({ length: 30 }, (_, i) => q(`a${i}`, "s1"));
    let n = 0; const rng = () => { n = (n * 9301 + 49297) % 233280; return n / 233280; };
    expect(pickQuestions([bank], 10, rng).map((x) => x.id)).not.toEqual(pickQuestions([bank], 10, rng).map((x) => x.id));
  });
});

describe("marking", () => {
  const snapshot = [q("1", "s", 0), q("2", "s", 1), q("3", "s", 2), q("4", "s", 0)];
  it("needs more than half: exactly 50% fails", () => {
    expect(mark(snapshot, new Map([["1", 0], ["2", 1]])).passed).toBe(false);
    const three = mark(snapshot, new Map([["1", 0], ["2", 1], ["3", 2]]));
    expect(three).toMatchObject({ percent: 75, correct: 3, passed: true });
  });
  it("counts a missing or out-of-range answer as wrong and never passes an empty test", () => {
    const m = mark(snapshot, new Map([["1", 9], ["2", -1]]));
    expect(m.correct).toBe(0); expect(m.results[0]!.chosen).toBeNull();
    expect(mark([], new Map()).passed).toBe(false);
  });
  it("reveals the right answer for every question", () => { expect(mark(snapshot, new Map()).results.map((r) => r.answer)).toEqual([0, 1, 2, 0]); });
});

describe("waiting after a failed test", () => {
  const failed = new Date("2026-12-17T10:00:00Z");
  it("waits ten minutes", () => {
    expect(retryAt(null, failed)).toBeNull();
    expect(retryAt(failed, new Date(failed.getTime() + COOLDOWN_MS - 1))?.getTime()).toBe(failed.getTime() + COOLDOWN_MS);
    expect(retryAt(failed, new Date(failed.getTime() + COOLDOWN_MS))).toBeNull();
  });
});

describe("roadmap files", () => {
  it("accepts the Section 1 file in the repository", () => {
    const result = readRoadmap(JSON.parse(fs.readFileSync(new URL("../../docs/roadmap/fullstack.json", import.meta.url), "utf8")));
    expect(result.errors).toEqual([]);
    expect(result.roadmap!.sections[0]!.stages).toHaveLength(3);
  });
  const files = { fullstack: 22, cloud: 18, ml: 18, "cloud-ml": 7 };
  const loaded = Object.entries(files).map(([name, stages]) => ({ name, stages, ...readRoadmap(JSON.parse(fs.readFileSync(new URL(`../../docs/roadmap/${name}.json`, import.meta.url), "utf8"))) }));
  it.each(loaded)("accepts the $name roadmap with its stages and a test pool of 20 questions each", ({ roadmap, errors, stages }) => {
    expect(errors).toEqual([]);
    const all = roadmap!.sections.flatMap((x) => x.stages);
    expect(all).toHaveLength(stages);
    for (const st of all) expect(st.unlockQuestions, st.id).toHaveLength(20);
  });
  it("uses no stage, topic-bearing stage or task id twice across the roadmaps, because the database keys them globally", () => {
    const ids = loaded.flatMap(({ roadmap }) => roadmap!.sections.flatMap((x) => x.stages.flatMap((st) => [st.id, ...st.tasks.map((t) => t.id)])));
    expect(ids.length - new Set(ids).size).toBe(0);
  });
  it("links no video resource to a YouTube channel page, because the in-app player can only play a video or a playlist", () => {
    const links = loaded.flatMap(({ roadmap }) => roadmap!.sections.flatMap((x) => x.stages.flatMap((st) => [...st.resources.map((r) => r.url), ...st.topics.map((t) => t.video?.url)])));
    expect(links.filter((u) => u && /youtube\.com\/(@|c\/|channel\/|user\/)/.test(u))).toEqual([]);
  });
  it("does not let the longest option give the answer away in more than 40% of a stage's questions", () => {
    for (const { name, roadmap } of loaded) for (const st of roadmap!.sections.flatMap((x) => x.stages)) expect(lengthTell(st.unlockQuestions), `${name} ${st.id}`).toBeLessThanOrEqual(0.4);
  });
  it("lists every problem: a rubric that does not add to 100, an answer outside the options, a link missing", () => {
    const bad = { track: "t", title: "T", sections: [{ id: "s", title: "S", objective: "", weeks: "", milestone: "", stages: [{ id: "a", title: "A", topics: [{ title: "T", subtopics: [] }],
      resources: [{ kind: "video", creator: "x", language: "en", topic: "t", url: null, status: "found" }],
      tasks: [{ id: "t1", title: "T", kind: "mini", brief: "b", rubric: [{ criterion: "c", points: 90 }] }],
      unlockQuestions: [{ question: "q", options: ["a", "b"], answer: 5, explanation: "" }] }] }] };
    expect(readRoadmap(bad).errors.length).toBe(3);
  });
});

describe("ticking topics", () => {
  const rows = [
    { id: "a", stageId: "s1", parentId: null }, { id: "a1", stageId: "s1", parentId: "a" }, { id: "a2", stageId: "s1", parentId: "a" },
    { id: "b", stageId: "s1", parentId: null }, // a major topic with no subtopics
    { id: "c", stageId: "s2", parentId: null }, { id: "c1", stageId: "s2", parentId: "c" }
  ];
  it("ticks every subtopic with its major topic, and clears them together", () => {
    const on = applyTick(rows, new Set(), "a", true);
    expect([...on].sort()).toEqual(["a", "a1", "a2"]);
    expect([...applyTick(rows, on, "a", false)]).toEqual([]);
  });
  it("ticks a major topic once its last subtopic is ticked, and unticks it when one is cleared", () => {
    const half = applyTick(rows, new Set(), "a1", true);
    expect([...half]).toEqual(["a1"]);
    const all = applyTick(rows, half, "a2", true);
    expect(all.has("a")).toBe(true);
    const back = applyTick(rows, all, "a1", false);
    expect([...back].sort()).toEqual(["a2"]);
  });
  it("ignores a topic that does not exist and leaves the input alone", () => {
    const start = new Set(["a1"]);
    expect([...applyTick(rows, start, "zzz", true)]).toEqual(["a1"]);
    expect([...start]).toEqual(["a1"]);
  });
  it("counts the items a student actually ticks: subtopics, or a major topic that has none", () => {
    expect(topicProgress(rows, new Set(["a1", "b"])).get("s1")).toEqual({ done: 2, total: 3 });
    expect(topicProgress(rows, new Set()).get("s2")).toEqual({ done: 0, total: 1 });
  });
});

describe("length tell in a stage's questions", () => {
  const q = (options: string[], answer: number) => ({ options, answer });
  it("is the share of questions whose correct option is clearly the longest", async () => {
    const { lengthTell } = await import("../src/modules/roadmaps/logic.js");
    expect(lengthTell([])).toBe(0);
    const long = "a much longer correct answer";
    expect(lengthTell([q(["short one", long, "short two", "short three"], 1), q(["same length a", "same length b", "same length c", "same length d"], 1)])).toBe(0.5);
    expect(lengthTell([q(["x", "abc", "ab", "a"], 1)])).toBe(0); // very short answers are ignored
    expect(lengthTell([q(["about the same size", "just about the same", "roughly the same!!", "close in length ok"], 0)])).toBe(0);
  });
});
