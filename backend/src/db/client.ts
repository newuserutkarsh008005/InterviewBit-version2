import { PrismaPg } from "@prisma/adapter-pg";
import { PrismaClient } from "../generated/prisma/client.ts";

export function createDb(connectionString: string): PrismaClient {
  // Neon's free compute sleeps when idle, so allow time for it to wake.
  const adapter = new PrismaPg({ connectionString, connectionTimeoutMillis: 15_000 });
  return new PrismaClient({ adapter });
}
