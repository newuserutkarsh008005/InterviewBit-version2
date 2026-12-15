import { useMemo } from "react";
import { useQuestions } from "../../apps/data.ts";
import { useShell } from "../../apps/context.ts";
import { useItems } from "../local/collection.ts";
import type { Searchable } from "./host.ts";

const slugOf = (name: string) => name.toLowerCase().trim().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "");

/** Everything the terminal and the palette can search, read from the same caches the apps use. */
export function useSearchable(): { data: Searchable; questionsError: string | undefined; loading: boolean } {
  const { owner } = useShell();
  const questions = useQuestions();
  const notes = useItems("notes", owner).items;
  const snippets = useItems("snippets", owner).items;
  const data = useMemo<Searchable>(() => ({
    questions: (questions.data ?? []).map((q) => ({ slug: q.slug, title: q.title, difficulty: q.difficulty, topic: q.topic?.name ? { slug: q.topic.slug ?? slugOf(q.topic.name), name: q.topic.name } : undefined })),
    notes, snippets,
  }), [questions.data, notes, snippets]);
  return { data, questionsError: questions.error, loading: questions.loading && !questions.data };
}
