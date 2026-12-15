// Company-wise question lists: import from CSV folders into Company / QuestionCompany, then the routes that read them.
import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { randomUUID } from "node:crypto";
import request from "supertest";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createApp } from "../src/app.js";
import { createPrismaClient } from "../src/config/database.js";
import { loadEnvironment } from "../src/config/environment.js";
import { AuthService } from "../src/modules/auth/auth.service.js";
import { companyName, importCompanies, leetcodeSlug, parseCsv, readCompanies } from "../src/modules/companies/import.js";
import { seedBank } from "./helpers/bank.js";

const url = process.env.TEST_DATABASE_URL;
if (!url) throw new Error("TEST_DATABASE_URL is not set");
if (!/@(127\.0\.0\.1|localhost)[:/]/.test(url)) throw new Error("TEST_DATABASE_URL must be a local database");
const env = loadEnvironment({ NODE_ENV: "test", DATABASE_URL: url, JWT_ACCESS_SECRET: "a", CSRF_SECRET: "c", COOKIE_SECURE: "false", LOG_LEVEL: "silent", RATE_LIMIT_MAX_REQUESTS: "100000" });
const prisma = createPrismaClient(url);

const HEAD = "ID,URL,Title,Difficulty,Acceptance %,Frequency %\n";
const row = (id: number, slug: string, title: string, freq: string) => `${id},https://leetcode.com/problems/${slug},${title},Medium,40.0%,${freq}\n`;
let root = "";
let A: { slug: string; problem: string }, B: typeof A, C: typeof A;
const write = (company: string, files: Record<string, string>) => {
  mkdirSync(path.join(root, company), { recursive: true });
  for (const [name, body] of Object.entries(files)) writeFileSync(path.join(root, company, name), HEAD + body);
};

beforeAll(async () => {
  await seedBank(prisma);
  // Other test files read the same database, so this one only reads questions that are already published and removes what it adds.
  const published = await prisma.question.findMany({ where: { status: "PUBLISHED", sourceUrl: { not: null } }, orderBy: { slug: "asc" }, take: 3 });
  const [a, b, c] = published.map((q) => ({ slug: q.slug, problem: leetcodeSlug(q.sourceUrl)! }));
  A = a!; B = b!; C = c!;
  root = mkdtempSync(path.join(tmpdir(), "companies-"));
  write("zz-acme-corp", {
    "all.csv": row(15, A.problem, "A", "100.0%") + row(704, B.problem, "B", "50.0%") + row(1, "not-in-our-bank", "Nope", "75.0%"),
    "thirty-days.csv": row(15, A.problem, "A", "100.0%"),
    "six-months.csv": row(15, A.problem, "A", "100.0%") + row(704, B.problem, "B", "50.0%"),
    "more-than-six-months.csv": row(1, "not-in-our-bank", "Nope", "75.0%")
  });
  write("zz-tcs", { "all.csv": row(11, C.problem, '"C, with a comma"', "25.0%") });
  write("zz-only-others", { "all.csv": row(1, "not-in-our-bank", "Nope", "75.0%") });
  mkdirSync(path.join(root, "src"), { recursive: true }); // not a company folder
}, 120_000);
afterAll(async () => { rmSync(root, { recursive: true, force: true }); await prisma.contest.deleteMany({ where: { companySlug: { startsWith: "zz-" } } });
  await prisma.company.deleteMany({ where: { slug: { startsWith: "zz-" } } }); await prisma.$disconnect(); });

describe("reading the lists", () => {
  it("parses quoted titles with commas and doubled quotes", () => {
    expect(parseCsv(`${HEAD}1,https://leetcode.com/problems/a,"A, B ""C""",Easy,1.0%,5.0%\r\n`)).toEqual([{ ID: "1", URL: "https://leetcode.com/problems/a", Title: 'A, B "C"', Difficulty: "Easy", "Acceptance %": "1.0%", "Frequency %": "5.0%" }]);
    expect(parseCsv("")).toEqual([]);
  });
  it("names companies from their folder and reads the problem from the link", () => {
    expect(companyName("akuna-capital")).toBe("Akuna Capital"); expect(companyName("tcs")).toBe("TCS"); expect(companyName("google")).toBe("Google");
    expect(leetcodeSlug("https://leetcode.com/problems/two-sum/description/?x=1")).toBe("two-sum"); expect(leetcodeSlug("nope")).toBeNull();
  });
  it("keeps the shortest recency window and the frequency from the full list, and skips folders that are not companies", async () => {
    const companies = await readCompanies(root);
    expect(companies.map((c) => c.slug)).toEqual(["zz-acme-corp", "zz-only-others", "zz-tcs"]);
    const acme = companies[0]!.links;
    expect(acme.find((l) => l.problem === A.problem)).toMatchObject({ frequency: 100, recency: "LAST_30_DAYS" });
    expect(acme.find((l) => l.problem === B.problem)).toMatchObject({ frequency: 50, recency: "LAST_6_MONTHS" });
    expect(acme.find((l) => l.problem === "not-in-our-bank")).toMatchObject({ recency: "OLDER" });
  });
});

describe("importing and using them", () => {
  it("links only the questions the bank holds, ignores the rest, and can be run again", async () => {
    const first = await importCompanies(prisma, await readCompanies(root));
    expect(first).toMatchObject({ companiesInFolder: 3, companiesWritten: 2, links: 3, ignoredRows: 2 });
    expect(await prisma.company.findMany({ where: { slug: { startsWith: "zz-" } }, select: { slug: true, name: true }, orderBy: { slug: "asc" } })).toEqual([{ slug: "zz-acme-corp", name: "Zz Acme Corp" }, { slug: "zz-tcs", name: "Zz Tcs" }]);
    const second = await importCompanies(prisma, await readCompanies(root));
    expect(second.links).toBe(3);
    expect(await prisma.questionCompany.count({ where: { company: { slug: { startsWith: "zz-" } } } })).toBe(3);
    expect(await prisma.company.count({ where: { slug: { startsWith: "zz-" } } })).toBe(2);
  });

  it("updates a link's figures on re-import without touching anything else", async () => {
    await prisma.questionCompany.updateMany({ data: { frequency: 1 } });
    await importCompanies(prisma, await readCompanies(root));
    const link = await prisma.questionCompany.findFirstOrThrow({ where: { question: { slug: A.slug }, company: { slug: "zz-acme-corp" } } });
    expect(link).toMatchObject({ frequency: 100, recency: "LAST_30_DAYS" });
  });

  it("serves them through the company and question routes", async () => {
    const user = await prisma.user.create({ data: { authSubject: `co|${randomUUID()}` } });
    const session = await new AuthService(prisma, env).createSession(user, {});
    const get = (p: string) => request(createApp(prisma, env)).get(`/api/v1${p}`).set("cookie", `access_token=${session.accessToken}`);

    const list = (await get("/companies")).body.data.filter((c: any) => c.slug.startsWith("zz-"));
    expect(list).toEqual([{ slug: "zz-acme-corp", name: "Zz Acme Corp", questionCount: 2 }, { slug: "zz-tcs", name: "Zz Tcs", questionCount: 1 }]);
    const detail = (await get("/companies/zz-acme-corp")).body.data;
    expect(detail).toMatchObject({ slug: "zz-acme-corp", name: "Zz Acme Corp", questionCount: 2 });
    const questions = (await get("/companies/zz-acme-corp/questions")).body.data;
    expect(questions.items.map((q: any) => q.slug)).toEqual([A.slug, B.slug]); // most often asked first
    expect(questions.items[0].company).toEqual({ frequency: 100, recency: "LAST_30_DAYS" });
    expect(JSON.stringify(questions)).not.toMatch(/referenceSolution|isHidden/);
    expect((await get("/companies/zz-only-others")).status).toBe(404);
    expect((await get("/questions?company=zz-tcs")).body.data.map((q: any) => q.slug)).toEqual([C.slug]);
    expect((await get("/questions/metadata")).body.data.companies).toEqual(expect.arrayContaining(["zz-acme-corp", "zz-tcs"]));
  });
});

describe("company contests", () => {
  const window = (days = 1) => ({ startsAt: new Date(Date.now() + days * 86_400_000).toISOString(), endsAt: new Date(Date.now() + (days + 1) * 86_400_000).toISOString(), durationSec: 5400 });
  async function signIn(role: "ADMIN" | "CANDIDATE") {
    const user = await prisma.user.create({ data: { authSubject: `cc|${randomUUID()}`, role } });
    const session = await new AuthService(prisma, env).createSession(user, {});
    const csrf = (await request(createApp(prisma, env)).get("/api/v1/auth/csrf")).body.data.csrfToken;
    const cookie = `access_token=${session.accessToken}; csrf_token=${csrf}`;
    return { post: (p: string, body: object) => request(createApp(prisma, env)).post(`/api/v1${p}`).set("cookie", cookie).set("x-csrf-token", csrf).send(body) };
  }

  it("builds a draft from the company's most-asked questions and shows what it chose", async () => {
    const admin = await signIn("ADMIN");
    const response = await admin.post("/contests/from-company", { companySlug: "zz-acme-corp", problemCount: 2, ...window() });
    expect(response.status, JSON.stringify(response.body)).toBe(201);
    const data = response.body.data;
    expect(data).toMatchObject({ companySlug: "zz-acme-corp", status: "DRAFT", problemCount: 2, title: expect.stringContaining("Zz Acme Corp") });
    expect(data.selection.map((item: any) => item.slug).sort()).toEqual([A.slug, B.slug].sort());
    expect(data.selection.every((item: any) => [100, 200, 300].includes(item.points))).toBe(true);
    const stored = await prisma.contestProblem.findMany({ where: { contest: { slug: data.slug } }, orderBy: { position: "asc" } });
    expect(stored.map((p) => p.questionSlug)).toEqual(data.selection.map((item: any) => item.slug));
  });

  it("can publish at once, and refuses a repeated slug", async () => {
    const admin = await signIn("ADMIN");
    const first = await admin.post("/contests/from-company", { companySlug: "zz-acme-corp", problemCount: 2, slug: "zz-open-round", publish: true, ...window(2) });
    expect(first.status).toBe(201); expect(first.body.data.status).toBe("PUBLISHED");
    expect((await admin.post("/contests/from-company", { companySlug: "zz-acme-corp", problemCount: 2, slug: "zz-open-round", ...window(2) })).body.error.code).toBe("CONTEST_SLUG_TAKEN");
  });

  it("refuses what it cannot build honestly", async () => {
    const admin = await signIn("ADMIN"); const candidate = await signIn("CANDIDATE");
    expect((await candidate.post("/contests/from-company", { companySlug: "zz-acme-corp", ...window() })).status).toBe(403);
    expect((await admin.post("/contests/from-company", { companySlug: "zz-nobody", ...window() })).body.error.code).toBe("COMPANY_NOT_FOUND");
    expect((await admin.post("/contests/from-company", { companySlug: "zz-acme-corp", problemCount: 5, ...window() })).body.error.code).toBe("NOT_ENOUGH_QUESTIONS");
    expect((await admin.post("/contests/from-company", { companySlug: "zz-acme-corp", problemCount: 2, startsAt: window().endsAt, endsAt: window().startsAt, durationSec: 600 })).body.error.code).toBe("INVALID_CONTEST");
    expect((await admin.post("/contests/from-company", { companySlug: "zz-acme-corp", problemCount: 1, ...window() })).status).toBe(400);
  });
});
