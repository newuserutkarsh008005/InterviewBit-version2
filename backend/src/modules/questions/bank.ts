/*
 * The question bank is PostgreSQL (Question, QuestionTestCase and their Topic, Subtopic and Pattern parents). The JSON files under
 * /question are import sources only (see import.cli.ts); nothing at runtime reads them.
 *
 * Callers still work with a flat "record" (taxonomy as { slug, name } objects, tests as args/expected). `toRecord` builds it from a row,
 * field by field, so no column is dropped on the way and nothing is invented for a column that does not exist.
 */
import type { PrismaClient } from "../../generated/prisma/client.js";

/** A client or an open transaction: both expose `question`. */
export type QuestionDb = Pick<PrismaClient, "question">;

const include = { topic: true, Subtopic: true, Pattern: true, testCases: { orderBy: { position: "asc" as const } }, companies: { include: { company: true } } };
const order = [{ createdAt: "asc" as const }, { slug: "asc" as const }];
type Row = Awaited<ReturnType<ReturnType<typeof fetcher>>>[number];
const fetcher = (db: QuestionDb) => (where: object) => db.question.findMany({ where, include, orderBy: order });

/*
 * Reading the bank is the heaviest query in the app (every question with its taxonomy, companies and tests), and many screens ask for it at once.
 * So the rows are kept in memory for a short time and shared by everyone who asks meanwhile.
 *
 * Why this cannot serve stale data from a change made through this server:
 *  - The only code in this process that changes the bank is the admin questions router, which calls `invalidateQuestionCache()` once its
 *    request has finished (so after the change is committed).
 *  - A read that began before an invalidation can never be stored afterwards: stored results belong to a generation, and new reads use the new one.
 *  - A failed read is never kept, and a read inside a transaction (which can see its own unsaved changes) never uses the cache.
 * A change made by another process (the import and repair command-line tools, or another copy of the server) is seen after at most `ttlMs`.
 */
export const questionCache = {
  /** How long rows are kept. Off while testing, because tests change the database directly. Set to 0 to turn the cache off. */
  ttlMs: process.env.NODE_ENV === "test" ? 0 : 30_000
};
type Slot = { at: number; rows: Promise<Row[]> };
type Store = { generation: number; slots: Map<string, Slot> };
const stores = new WeakMap<object, Store>();
let generation = 0;
/** Forget everything kept. Call it after any change to questions, their tests, companies or taxonomy. */
export function invalidateQuestionCache() { generation++; }

function cachedRows(db: QuestionDb, where: object): Promise<Row[]> {
  const read = () => fetcher(db)(where);
  // A transaction object has no $transaction of its own; it may hold uncommitted changes, so it always reads the database.
  if (questionCache.ttlMs <= 0 || !("$transaction" in db)) return read();
  let store = stores.get(db);
  if (!store || store.generation !== generation) { store = { generation, slots: new Map() }; stores.set(db, store); }
  const key = JSON.stringify(where);
  const kept = store.slots.get(key);
  if (kept && Date.now() - kept.at < questionCache.ttlMs) return kept.rows;
  const rows = read();
  const mine = store;
  mine.slots.set(key, { at: Date.now(), rows });
  rows.catch(() => { if (mine.slots.get(key)?.rows === rows) mine.slots.delete(key); });
  return rows;
}
/** Each caller gets its own copy, so one caller changing a record cannot change what the next one sees. */
const rowsFor = async (db: QuestionDb, where: object): Promise<Row[]> => {
  const rows = await cachedRows(db, where);
  return questionCache.ttlMs > 0 && "$transaction" in db ? structuredClone(rows) : rows;
};

/** constraints is stored as a JSON string (see the importer); text that is not JSON is passed on unchanged rather than dropped. */
function constraintsOf(stored: string): unknown {
  try { return JSON.parse(stored); } catch { return stored; }
}

export type CompanyLink = { slug: string; name: string; frequency: number | null; recency: string };

function companyLinks(row: Row): CompanyLink[] {
  return ((row as any).companies ?? [])
    .map((link: any): CompanyLink => ({ slug: String(link.company.slug), name: String(link.company.name), frequency: link.frequency as number | null, recency: String(link.recency) }))
    .sort((a: CompanyLink, b: CompanyLink) => (b.frequency ?? 0) - (a.frequency ?? 0) || a.slug.localeCompare(b.slug));
}

export function toRecord(row: Row) {
  return {
    id: row.id,
    slug: row.slug,
    title: row.title,
    sourceUrl: row.sourceUrl,
    statement: row.statement,
    constraints: constraintsOf(row.constraints),
    difficulty: row.difficulty,
    rating: row.rating,
    rarity: row.rarity,
    adaptiveWeight: row.adaptiveWeight,
    status: row.status,
    topic: { slug: row.topic.slug, name: row.topic.name },
    subtopic: { slug: row.Subtopic.slug, name: row.Subtopic.name },
    pattern: { slug: row.Pattern.slug, name: row.Pattern.name },
    subPattern: row.subPattern,
    functionName: row.functionName,
    signature: row.signature,
    starterCode: row.starterCode,
    referenceSolution: row.referenceSolution,
    expectedTimeComplexity: row.expectedTimeComplexity,
    expectedSpaceComplexity: row.expectedSpaceComplexity,
    acceptableApproaches: row.acceptableApproaches,
    concepts: row.concepts,
    prerequisites: row.prerequisites,
    commonMistakes: row.commonMistakes,
    edgeCaseConcepts: row.edgeCaseConcepts,
    interviewerIntent: row.interviewerIntent,
    skillsEvaluated: row.skillsEvaluated,
    failureModes: row.failureModes,
    difficultyDimensions: row.difficultyDimensions,
    resources: row.resources,
    // Company slugs, most often asked first. Each also carries how often and how recently the company asked it.
    companies: companyLinks(row).map((link: { slug: string }) => link.slug),
    companyDetails: companyLinks(row),
    testCases: row.testCases.map((test) => ({ position: test.position, category: test.category, isHidden: test.isHidden, args: test.args, expected: test.expected }))
  };
}
export type QuestionRecord = ReturnType<typeof toRecord>;

/** Draft and archived questions are never served; only PUBLISHED ones may be listed, practised or selected. */
export const PUBLISHED = "PUBLISHED" as const;

/**
 * Published questions in a stable order (import order, then slug). The structural filters run in the database;
 * `company` is applied here, on the records' company slugs.
 */
export async function activeQuestions(db: QuestionDb, filter: QuestionFilter = {}): Promise<QuestionRecord[]> {
  const where = {
    status: PUBLISHED,
    ...(filter.difficulty && { difficulty: filter.difficulty as never }),
    ...(filter.topic && { topic: { slug: filter.topic } }),
    ...(filter.subtopic && { Subtopic: { slug: filter.subtopic } }),
    ...(filter.pattern && { Pattern: { slug: filter.pattern } }),
    ...(filter.search && { OR: [{ title: { contains: filter.search, mode: "insensitive" as const } }, { statement: { contains: filter.search, mode: "insensitive" as const } }] })
  };
  const records = (await rowsFor(db, where)).map(toRecord);
  return filter.company ? records.filter((record) => companiesOf(record).includes(filter.company!)) : records;
}

export async function findActive(db: QuestionDb, slug: string): Promise<QuestionRecord | null> {
  const row = (await rowsFor(db, { slug, status: PUBLISHED }))[0];
  return row ? toRecord(row) : null;
}

/** Every stored question whatever its status. Only for naming the topic of something a user already did; never for serving a question. */
export async function readQuestions(db: QuestionDb): Promise<QuestionRecord[]> {
  return (await rowsFor(db, {})).map(toRecord);
}

export function taxonomyEntry(value: unknown, fallback?: unknown): { slug: string; name: string } {
  const entry = typeof value === "object" && value !== null ? value as { slug?: unknown; name?: unknown } : null;
  const rawSlug = typeof value === "string" ? value : entry?.slug ?? fallback;
  const slug = String(rawSlug ?? "").trim().toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "");
  if (!slug) throw new Error("Question is missing taxonomy metadata");
  const rawName = typeof value === "string" ? value : entry?.name;
  // A stored name is used exactly as stored. Only a name derived from a bare slug is title-cased.
  const name = rawName && rawName !== slug ? String(rawName) : slug.replace(/-/g, " ").replace(/\b\w/g, (letter) => letter.toUpperCase());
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
/** The slugs of the companies that have asked this question (Company / QuestionCompany). Empty when none are stored. */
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
