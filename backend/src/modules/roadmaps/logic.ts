/* The roadmap rules, with no database in them: which stages are open, which questions a test serves, and how a test is marked. */

export const PASS_PERCENT = 50;
export const STAGE_TEST_SIZE = 10;
export const JUMP_TEST_SIZE = 15;
export const COOLDOWN_MS = 10 * 60_000;

export type StageStatus = "locked" | "open" | "passed" | "skipped";
export type Stored = "OPEN" | "PASSED" | "SKIPPED";

/** A stage with no saved progress is open if it is the first one and locked otherwise. */
export function statusOf(position: number, stored: Stored | undefined): StageStatus {
  if (stored) return stored.toLowerCase() as StageStatus;
  return position === 1 ? "open" : "locked";
}

/** Passing a stage opens the one after it, unless that one already has progress. */
export function afterPass(stages: ReadonlyArray<{ id: string; position: number }>, progress: ReadonlyMap<string, Stored>, passedId: string) {
  const sorted = [...stages].sort((a, b) => a.position - b.position);
  const at = sorted.findIndex((s) => s.id === passedId);
  const next = at >= 0 ? sorted[at + 1] : undefined;
  return { pass: passedId, open: next && !progress.has(next.id) ? next.id : null };
}

/** A jump to a locked stage: every earlier stage not yet passed is skipped, and the target opens. */
export function afterJump(stages: ReadonlyArray<{ id: string; position: number }>, progress: ReadonlyMap<string, Stored>, targetId: string) {
  const target = stages.find((s) => s.id === targetId);
  if (!target) return { skip: [] as string[], open: null };
  const skip = stages.filter((s) => s.position < target.position && progress.get(s.id) !== "PASSED").map((s) => s.id);
  return { skip, open: targetId };
}

export type BankQuestion = { id: string; stageId: string; prompt: string; options: string[]; answer: number; explanation: string };

const shuffled = <T>(items: readonly T[], rng: () => number) => {
  const out = [...items];
  for (let i = out.length - 1; i > 0; i--) { const j = Math.floor(rng() * (i + 1)); [out[i], out[j]] = [out[j]!, out[i]!]; }
  return out;
};

/** Questions for a test: random from one stage's bank, or taken in turn from several banks so every skipped stage is represented. */
export function pickQuestions(banks: ReadonlyArray<ReadonlyArray<BankQuestion>>, size: number, rng: () => number = Math.random): BankQuestion[] {
  const queues = banks.filter((bank) => bank.length).map((bank) => shuffled(bank, rng));
  const picked: BankQuestion[] = [];
  while (picked.length < size && queues.some((q) => q.length)) {
    for (const queue of queues) {
      const item = queue.shift();
      if (item && picked.length < size) picked.push(item);
    }
  }
  return shuffled(picked, rng);
}

export type Marked = { percent: number; correct: number; total: number; passed: boolean; results: Array<{ id: string; chosen: number | null; answer: number; correct: boolean; explanation: string }> };

/** Marks a test from the questions as they were served. A missing or out-of-range answer is wrong. */
export function mark(snapshot: ReadonlyArray<BankQuestion>, chosen: ReadonlyMap<string, number>): Marked {
  const results = snapshot.map((q) => {
    const pick = chosen.get(q.id);
    const valid = Number.isInteger(pick) && pick! >= 0 && pick! < q.options.length;
    return { id: q.id, chosen: valid ? pick! : null, answer: q.answer, correct: valid && pick === q.answer, explanation: q.explanation };
  });
  const correct = results.filter((r) => r.correct).length;
  const total = snapshot.length;
  const percent = total ? Math.round((100 * correct) / total) : 0;
  // strictly more than the pass mark: exactly half is not enough
  return { percent, correct, total, passed: total > 0 && percent > PASS_PERCENT, results };
}

/** When a failed test can be tried again, or null if it can be now. */
export function retryAt(lastFailedFinish: Date | null, now: Date): Date | null {
  if (!lastFailedFinish) return null;
  const at = new Date(lastFailedFinish.getTime() + COOLDOWN_MS);
  return at > now ? at : null;
}

/* ---------- topics and ticks ---------- */

export type TopicRow = { id: string; stageId: string; parentId: string | null };

/** What a tick does. Ticking a major topic ticks all its subtopics; a major topic is ticked exactly when all of its subtopics are. */
export function applyTick(topics: ReadonlyArray<TopicRow>, checked: ReadonlySet<string>, topicId: string, done: boolean): Set<string> {
  const next = new Set(checked);
  const topic = topics.find((t) => t.id === topicId);
  if (!topic) return next;
  const set = (id: string) => (done ? next.add(id) : next.delete(id));
  set(topicId);
  const children = topics.filter((t) => t.parentId === topicId);
  for (const child of children) set(child.id);
  if (topic.parentId) {
    const siblings = topics.filter((t) => t.parentId === topic.parentId);
    if (siblings.every((s) => next.has(s.id))) next.add(topic.parentId); else next.delete(topic.parentId);
  }
  return next;
}

/** Ticked and total items per stage, counting a subtopic or a major topic that has none, so a major topic is never counted twice. */
export function topicProgress(topics: ReadonlyArray<TopicRow>, checked: ReadonlySet<string>): Map<string, { done: number; total: number }> {
  const parents = new Set(topics.flatMap((t) => (t.parentId ? [t.parentId] : [])));
  const out = new Map<string, { done: number; total: number }>();
  for (const t of topics) {
    if (parents.has(t.id)) continue;
    const row = out.get(t.stageId) ?? { done: 0, total: 0 };
    row.total++;
    if (checked.has(t.id)) row.done++;
    out.set(t.stageId, row);
  }
  return out;
}

/** A video is shown to students once it has a link; an entry without one is only a placeholder. */
export const SHOWN_STATUSES = ["FOUND", "OFFICIAL", "VERIFIED"] as const;

/**
 * How often the correct option is clearly the longest: more than 15% longer than every other option. A test where that is usually true can be
 * passed by picking the longest answer, so a stage that does it too often should have its wrong options rewritten. Very short answers (code,
 * single words) are ignored because their options are naturally alike.
 */
export function lengthTell(questions: ReadonlyArray<{ options: ReadonlyArray<string>; answer: number }>): number {
  if (!questions.length) return 0;
  const clear = questions.filter((q) => {
    const right = q.options[q.answer]!.length;
    return right > 14 && right > 1.15 * Math.max(...q.options.filter((_, i) => i !== q.answer).map((o) => o.length));
  }).length;
  return clear / questions.length;
}
