// The question bank is served from PostgreSQL. These checks compare what the API returns with the JSON sources that were imported.
import request from "supertest";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createApp } from "../src/app.js";
import { createPrismaClient } from "../src/config/database.js";
import { loadEnvironment } from "../src/config/environment.js";
import { activeQuestions, findActive, readQuestions } from "../src/modules/questions/bank.js";
import { bank, seedBank, testsOf } from "./helpers/bank.js";

const url = process.env.TEST_DATABASE_URL;
if (!url) throw new Error("TEST_DATABASE_URL is not set");
if (!/@(127\.0\.0\.1|localhost)[:/]/.test(url)) throw new Error("TEST_DATABASE_URL must be a local database");
const env = loadEnvironment({ NODE_ENV: "test", DATABASE_URL: url, JWT_ACCESS_SECRET: "test-access", CSRF_SECRET: "test-csrf", COOKIE_SECURE: "false", EXECUTION_PROVIDER: "onlinecompiler", ONLINECOMPILER_API_KEY: "unused", RATE_LIMIT_MAX_REQUESTS: "100000" });
const prisma = createPrismaClient(url);
const app = createApp(prisma, env);
beforeAll(() => seedBank(prisma), 120_000);
afterAll(() => prisma.$disconnect());

const published = bank.filter((record) => record.status === "active");
const drafts = bank.filter((record) => record.status !== "active");

describe("question bank from the database", () => {
  it("serves exactly the published questions", async () => {
    const stored = await prisma.question.findMany({ where: { slug: { in: published.map((record) => record.slug) }, status: "PUBLISHED" } });
    expect(stored).toHaveLength(published.length);
    const slugs = (await activeQuestions(prisma)).map((record) => record.slug);
    for (const record of published) expect(slugs).toContain(record.slug);
    for (const record of drafts) expect(slugs).not.toContain(record.slug);
    expect(await findActive(prisma, drafts[0]!.slug)).toBeNull();
    expect((await request(app).get(`/api/v1/questions/${drafts[0]!.slug}`)).status).toBe(404);
    expect((await request(app).get(`/api/v1/questions/${drafts[0]!.slug}/similar`)).status).toBe(404);
  });

  it("keeps every stored field and test case of a question", async () => {
    const all = new Map((await readQuestions(prisma)).map((record) => [record.slug, record]));
    for (const source of bank) {
      const record = all.get(source.slug)!;
      expect(record, source.slug).toBeDefined();
      expect(record.starterCode).toEqual(source.starterCode);
      expect(record.referenceSolution).toEqual(source.referenceSolution);
      expect(record.resources).toEqual(source.resources);
      expect(record.signature).toEqual(source.signature);
      expect(record.constraints).toEqual(source.constraints);
      expect(record.topic.slug).toBe(typeof source.topic === "string" ? source.topic : source.topic.slug);
      expect(record.testCases.map(({ position, args, expected, isHidden }) => ({ position, args, expected, isHidden }))).toEqual(testsOf(source));
    }
  });

  it("lists, filters, sorts and pages like the file-based version did", async () => {
    const list = async (query: string) => (await request(app).get(`/api/v1/questions?${query}`)).body;
    const all = await list("limit=100&sort=rating&order=desc");
    expect(all.pagination.total).toBe(published.length);
    const ratings = all.data.map((item: any) => item.rating);
    expect(ratings).toEqual(ratings.toSorted((a: number, b: number) => b - a));
    const topic = all.data[0].topic.slug;
    expect((await list(`topic=${topic}&limit=100`)).pagination.total).toBe(published.length);
    expect((await list("topic=no-such-topic")).pagination.total).toBe(0);
    const easy = await list("difficulty=EASY&limit=100");
    expect(easy.data.every((item: any) => item.difficulty === "EASY")).toBe(true);
    const word = all.data[0].title.split(" ")[0].toUpperCase();
    expect((await list(`search=${word}&limit=100`)).data.some((item: any) => item.slug === all.data[0].slug)).toBe(true);
    expect((await list("page=2&limit=15")).data).toHaveLength(Math.max(0, published.length - 15));
  });

  it("exposes only visible tests and no private field", async () => {
    const slug = published[0]!.slug;
    const { body } = await request(app).get(`/api/v1/questions/${slug}`);
    expect(body.data.visibleTests).toHaveLength(published[0]!.testCases.filter((test: any) => test.isHidden === false).length);
    const text = JSON.stringify(body);
    for (const key of ["referenceSolution", "testCases", "interviewerIntent", "expectedOutput"]) expect(text).not.toContain(`"${key}"`);
    // A visible sample carries its named input and expected output; nothing from a hidden test does.
    const first = body.data.visibleTests[0];
    const source = testsOf(published[0]!).find((test: any) => !test.isHidden)!;
    expect(first.expected).toEqual(source.expected);
    expect(Object.keys(first.input)).toEqual(body.data.parameters);
    expect(body.data.inputFormat).toContain(body.data.parameters[0]);
  });

  it("builds metadata, topics and similar questions from the same rows", async () => {
    const meta = (await request(app).get("/api/v1/questions/metadata")).body.data;
    expect(meta.total).toBe(published.length);
    expect(Object.values(meta.difficulties).reduce((a: any, b: any) => a + b, 0)).toBe(published.length);
    const topics = (await request(app).get("/api/v1/questions/topics")).body.data;
    expect(topics.reduce((sum: number, topic: any) => sum + topic.count, 0)).toBe(published.length);
    const similar = (await request(app).get(`/api/v1/questions/${published[0]!.slug}/similar`)).body.data;
    expect(similar.items.length).toBeGreaterThan(0);
    expect(similar.items.every((item: any) => item.slug !== published[0]!.slug)).toBe(true);
  });

  it("does not serve an unpublished question after its status changes, and serves it again once published", async () => {
    const slug = published[1]!.slug;
    await prisma.question.update({ where: { slug }, data: { status: "ARCHIVED" } });
    try {
      expect((await request(app).get(`/api/v1/questions/${slug}`)).status).toBe(404);
      expect((await request(app).get("/api/v1/questions/metadata")).body.data.total).toBe(published.length - 1);
    } finally {
      await prisma.question.update({ where: { slug }, data: { status: "PUBLISHED" } });
    }
    expect((await request(app).get(`/api/v1/questions/${slug}`)).status).toBe(200);
  });
});
