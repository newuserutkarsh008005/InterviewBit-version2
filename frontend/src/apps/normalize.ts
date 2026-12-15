import type { Question } from "../pages/types.ts";

const named = (value: any) => (typeof value === "string" ? { name: value } : value);

/** Server builds differ: topics arrive as text or objects, and sample input as text or a value. */
export function toQuestion(raw: any): Question {
  return {
    ...raw,
    topic: named(raw.topic),
    subtopic: named(raw.subtopic),
    visibleTests: raw.visibleTests?.map((t: any) => ({ ...t, stdin: typeof t.stdin === "string" ? t.stdin : JSON.stringify(t.stdin) })),
  };
}
