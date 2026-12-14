import { defineConfig } from "prisma/config";
import { resolve } from "node:path";

try {
  process.loadEnvFile(resolve(import.meta.dirname, "../.env"));
} catch (error) {
  if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error;
}

export default defineConfig({
  schema: "prisma/schema.prisma",
  migrations: { path: "prisma/migrations" },
  datasource: {
    url: process.env.DIRECT_URL ?? process.env.DATABASE_URL
  }
});
