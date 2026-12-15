// A private, freshly migrated database on the same server as TEST_DATABASE_URL, for tests whose rules count rows across the whole table
// ("the last administrator") and so cannot share a database with test files running at the same time.
import { spawnSync } from "node:child_process";
import { randomUUID } from "node:crypto";
import { fileURLToPath } from "node:url";
import pg from "pg";
import { createPrismaClient } from "../../src/config/database.js";

export async function isolatedDatabase(testUrl: string) {
  const parsed = new URL(testUrl);
  if (!/^(127\.0\.0\.1|localhost)$/.test(parsed.hostname)) throw new Error("Isolated databases are only created on a local server");
  const name = `iso_${randomUUID().replace(/-/g, "").slice(0, 16)}`;
  const admin = new URL(testUrl); admin.pathname = "/postgres";
  const client = new pg.Client({ connectionString: admin.toString() });
  await client.connect();
  await client.query(`CREATE DATABASE ${name}`);
  await client.end();
  const url = new URL(testUrl); url.pathname = `/${name}`;
  const run = spawnSync("npx", ["prisma", "migrate", "deploy"], { cwd: fileURLToPath(new URL("../../", import.meta.url)), env: { ...process.env, DATABASE_URL: url.toString(), DIRECT_URL: url.toString() }, encoding: "utf8" });
  if (run.status !== 0) throw new Error(`Migrating the isolated database failed: ${run.stderr || run.stdout}`);
  const prisma = createPrismaClient(url.toString());
  return {
    url: url.toString(), prisma,
    async drop() {
      await prisma.$disconnect();
      const again = new pg.Client({ connectionString: admin.toString() });
      await again.connect();
      await again.query(`DROP DATABASE IF EXISTS ${name} WITH (FORCE)`);
      await again.end();
    }
  };
}
