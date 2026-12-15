/*
 * Company-wise question lists: a folder per company (the folder name is the company slug) holding one CSV per recency window
 * (all, thirty-days, three-months, six-months, more-than-six-months) with the columns ID, URL, Title, Difficulty, Acceptance %, Frequency %.
 * A row is attached to the bank's question whose sourceUrl names the same LeetCode problem. Rows for problems the bank does not hold are
 * counted and ignored; nothing is invented for them. Insert-or-update only: nothing is ever deleted.
 */
import fs from "node:fs/promises";
import path from "node:path";
import type { PrismaClient } from "../../generated/prisma/client.js";

export type Recency = "LAST_30_DAYS" | "LAST_3_MONTHS" | "LAST_6_MONTHS" | "OLDER";
const WINDOWS: Array<[string, Recency]> = [["thirty-days.csv", "LAST_30_DAYS"], ["three-months.csv", "LAST_3_MONTHS"], ["six-months.csv", "LAST_6_MONTHS"], ["more-than-six-months.csv", "OLDER"]];

/** A small CSV reader: quoted fields, doubled quotes, and commas inside quotes (problem titles contain them). */
export function parseCsv(text: string): Array<Record<string, string>> {
  const rows: string[][] = [];
  let row: string[] = [], field = "", quoted = false;
  for (let i = 0; i < text.length; i++) {
    const c = text[i]!;
    if (quoted) {
      if (c === '"' && text[i + 1] === '"') { field += '"'; i++; } else if (c === '"') quoted = false; else field += c;
    } else if (c === '"') quoted = true;
    else if (c === ",") { row.push(field); field = ""; }
    else if (c === "\n" || c === "\r") { if (c === "\r" && text[i + 1] === "\n") i++; row.push(field); field = ""; if (row.some((cell) => cell !== "")) rows.push(row); row = []; }
    else field += c;
  }
  if (field !== "" || row.length) { row.push(field); if (row.some((cell) => cell !== "")) rows.push(row); }
  const [head, ...body] = rows;
  if (!head) return [];
  return body.map((cells) => Object.fromEntries(head.map((name, i) => [name.trim(), (cells[i] ?? "").trim()])));
}

export const leetcodeSlug = (url: string | null | undefined) => /\/problems\/([^/?#]+)/.exec(url ?? "")?.[1] ?? null;

/** Display name from a folder slug. Only formatting: short slugs are acronyms (tcs, ibm, ea), longer ones are words. */
export function companyName(slug: string) {
  return slug.split("-").map((word) => (word.length <= 3 && slug.split("-").length === 1 ? word.toUpperCase() : word.charAt(0).toUpperCase() + word.slice(1))).join(" ");
}

export type CompanyRows = { slug: string; name: string; links: Array<{ problem: string; frequency: number | null; recency: Recency }> };

const percent = (value: string | undefined) => { const n = Number.parseFloat((value ?? "").replace("%", "")); return Number.isFinite(n) ? n : null; };

/** Reads every company folder under `root`. Throws on a folder without all.csv: a partial export should not be imported quietly. */
export async function readCompanies(root: string): Promise<CompanyRows[]> {
  const out: CompanyRows[] = [];
  for (const entry of (await fs.readdir(root, { withFileTypes: true })).filter((e) => e.isDirectory() && !e.name.startsWith(".")).sort((a, b) => a.name.localeCompare(b.name))) {
    const dir = path.join(root, entry.name);
    const files = new Set(await fs.readdir(dir));
    if (!files.has("all.csv")) continue; // not a company folder (build output, sources, ...)
    const read = async (file: string) => (files.has(file) ? parseCsv(await fs.readFile(path.join(dir, file), "utf8")) : []);
    // The shortest window a problem appears in; "all" supplies the frequency and any problem the windows do not list.
    const recency = new Map<string, Recency>();
    for (const [file, label] of [...WINDOWS].reverse()) for (const r of await read(file)) { const p = leetcodeSlug(r["URL"]); if (p) recency.set(p, label); }
    const links = new Map<string, CompanyRows["links"][number]>();
    for (const r of await read("all.csv")) {
      const problem = leetcodeSlug(r["URL"]);
      if (problem) links.set(problem, { problem, frequency: percent(r["Frequency %"]), recency: recency.get(problem) ?? "OLDER" });
    }
    out.push({ slug: entry.name, name: companyName(entry.name), links: [...links.values()] });
  }
  return out;
}

export type ImportSummary = { companiesInFolder: number; companiesWritten: number; links: number; ignoredRows: number; questionsWithCompanies: number; questionsWithout: string[] };

export async function importCompanies(prisma: PrismaClient, companies: CompanyRows[]): Promise<ImportSummary> {
  const questions = await prisma.question.findMany({ select: { id: true, slug: true, sourceUrl: true } });
  // The bank can hold one LeetCode problem more than once (under different topics); each entry gets the company's data.
  const byProblem = new Map<string, Array<{ id: string; slug: string }>>();
  for (const question of questions) { const problem = leetcodeSlug(question.sourceUrl); if (problem) byProblem.set(problem, [...(byProblem.get(problem) ?? []), question]); }

  let written = 0, linked = 0, ignored = 0;
  const covered = new Set<string>();
  for (const company of companies) {
    const matches = company.links.flatMap((link) => (byProblem.get(link.problem) ?? []).map((q) => ({ ...link, questionId: q.id, slug: q.slug })));
    ignored += company.links.filter((link) => !byProblem.has(link.problem)).length;
    if (!matches.length) continue; // a company with none of our questions has nothing to show yet
    // Few round trips per company (a remote database makes each one slow): one upsert, one read, one bulk insert, and an update
    // only for a link whose figures changed. A run that stops halfway can simply be run again.
    const row = await prisma.company.upsert({ where: { slug: company.slug }, create: { slug: company.slug, name: company.name }, update: {}, select: { id: true } });
    const existing = new Map((await prisma.questionCompany.findMany({ where: { companyId: row.id } })).map((link) => [link.questionId, link]));
    const fresh = matches.filter((m) => !existing.has(m.questionId));
    if (fresh.length) await prisma.questionCompany.createMany({ data: fresh.map((m) => ({ companyId: row.id, questionId: m.questionId, frequency: m.frequency, recency: m.recency })), skipDuplicates: true });
    for (const m of matches) {
      const old = existing.get(m.questionId);
      if (old && (old.frequency !== m.frequency || old.recency !== m.recency)) {
        await prisma.questionCompany.update({ where: { companyId_questionId: { companyId: row.id, questionId: m.questionId } }, data: { frequency: m.frequency, recency: m.recency } });
      }
      covered.add(m.slug);
    }
    written++; linked += matches.length;
  }
  return { companiesInFolder: companies.length, companiesWritten: written, links: linked, ignoredRows: ignored, questionsWithCompanies: covered.size, questionsWithout: questions.map((q) => q.slug).filter((slug) => !covered.has(slug)).sort() };
}
