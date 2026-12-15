/* The question files are the source of truth for what a candidate can be asked. */
import fs from "node:fs/promises";
import path from "node:path";

export async function readQuestions(): Promise<any[]> {
  const directory = path.resolve(process.cwd(), "../question");
  const files = (await fs.readdir(directory)).filter((file) => file.endsWith(".json"));
  const questions = [];
  for (const file of files) {
    const parsed = JSON.parse(await fs.readFile(path.join(directory, file), "utf8"));
    if (Array.isArray(parsed)) questions.push(...parsed);
  }
  return questions;
}

/** Only these may be listed, practised or selected. Drafts never leave the server. */
export const activeQuestions = async () => (await readQuestions()).filter((record) => record.status === "active");
export const findActive = async (slug: string) => (await activeQuestions()).find((record) => record.slug === slug) ?? null;

export function taxonomyEntry(value: unknown, fallback?: unknown): { slug: string; name: string } {
  const entry = typeof value === "object" && value !== null ? value as { slug?: unknown; name?: unknown } : null;
  const rawSlug = typeof value === "string" ? value : entry?.slug ?? fallback;
  const slug = String(rawSlug ?? "").trim().toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "");
  if (!slug) throw new Error("Question is missing taxonomy metadata");
  const rawName = typeof value === "string" ? value : entry?.name;
  const name = String(rawName && rawName !== slug ? rawName : slug.replace(/-/g, " ")).replace(/\b\w/g, (letter) => letter.toUpperCase());
  return { slug, name };
}

export function taxonomyOf(record: any) {
  return {
    topic: taxonomyEntry(record.topic, record.topicSlug),
    subtopic: taxonomyEntry(record.subtopic, record.subtopicSlug),
    pattern: taxonomyEntry(record.pattern, record.patternSlug)
  };
}

export const difficultyOf = (record: any) => String(record.difficulty || "MEDIUM").toUpperCase();
/** Company tags are optional data on a question record. Nothing is inferred when they are absent. */
export const companiesOf = (record: any): string[] => Array.isArray(record.companies) ? record.companies.map(String) : [];

export const testsFromRecord = (record: any) => (record.testCases ?? []).map((test: any, index: number) => ({
  position: test.position ?? index + 1,
  args: test.args ?? test.input,
  expected: test.expected ?? test.expectedOutput,
  isHidden: test.isHidden !== false
}));

export type QuestionFilter = { topic?: string; subtopic?: string; pattern?: string; difficulty?: string; search?: string; company?: string };

export function filterQuestions(records: any[], filter: QuestionFilter) {
  const needle = filter.search?.toLowerCase();
  return records.filter((record) => {
    if (filter.difficulty && difficultyOf(record) !== filter.difficulty) return false;
    if (filter.company && !companiesOf(record).includes(filter.company)) return false;
    if (needle && !`${record.title} ${record.statement}`.toLowerCase().includes(needle)) return false;
    if (!filter.topic && !filter.subtopic && !filter.pattern) return true;
    const taxonomy = taxonomyOf(record);
    return (!filter.topic || taxonomy.topic.slug === filter.topic)
      && (!filter.subtopic || taxonomy.subtopic.slug === filter.subtopic)
      && (!filter.pattern || taxonomy.pattern.slug === filter.pattern);
  });
}
