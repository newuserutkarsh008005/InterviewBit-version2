import readline from "node:readline/promises";
import { loadEnvironment } from "../../config/environment.js";
import { createPrismaClient } from "../../config/database.js";
import { CLI_ACTOR } from "./audit.js";
import { findUser, setRole } from "./users.service.js";
import { AdminError } from "./errors.js";

/**
 * npm run admin:grant -- <email|userId> [--revoke] [--confirm-host <host>]
 * Makes an account an administrator (or, with --revoke, removes the role). It names the database it will change and asks for the host
 * name to be typed back, so it cannot be pointed at the wrong database by accident. The change is written to the audit log as "cli".
 */
async function main() {
  const args = process.argv.slice(2);
  const revoke = args.includes("--revoke");
  const at = args.indexOf("--confirm-host");
  const confirmed = at >= 0 ? args[at + 1] : undefined;
  const target = args.find((arg, index) => !arg.startsWith("--") && index !== at + 1);
  if (!target) throw new Error("Usage: admin:grant -- <email|userId> [--revoke] [--confirm-host <database host>]");
  const env = loadEnvironment();
  if (!env.DATABASE_URL) throw new Error("DATABASE_URL is required");
  const host = new URL(env.DATABASE_URL).host;
  console.log(`Database: ${host}\nAccount:  ${target}\nChange:   ${revoke ? "remove the ADMIN role" : "grant the ADMIN role"}`);
  let typed = confirmed;
  if (typed === undefined) {
    if (!process.stdin.isTTY) throw new Error("Not an interactive terminal. Pass --confirm-host <database host> to confirm.");
    const rl = readline.createInterface({ input: process.stdin, output: process.stdout });
    typed = await rl.question("Type the database host to confirm: ");
    rl.close();
  }
  if (typed.trim() !== host) throw new Error("The host did not match. Nothing was changed.");
  const prisma = createPrismaClient(env.DATABASE_URL);
  try {
    const user = await findUser(prisma, target);
    if (!user) throw new Error("No account matches that email or id");
    const updated = await setRole(prisma, { userId: user.id, role: revoke ? "CANDIDATE" : "ADMIN", actor: CLI_ACTOR, selfCheck: false, reason: "admin:grant command" });
    console.log(`Done: ${updated.email ?? updated.id} is now ${updated.role}.`);
  } finally {
    await prisma.$disconnect();
  }
}

main().catch((error) => { console.error(error instanceof AdminError ? `${error.code}: ${error.message}` : error instanceof Error ? error.message : error); process.exitCode = 1; });
