// Runs generated programs with the local python3 and node, in place of OnlineCompiler.
import { spawn, spawnSync } from "node:child_process";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import type { OnlineCompilerRunResult, SupportedLanguage } from "../../src/modules/execution/types.js";

export const hasRuntimes = spawnSync("python3", ["--version"]).status === 0;

export const localProvider = {
  run({ language, sourceCode, stdin }: { language: SupportedLanguage; sourceCode: string; stdin: string }): Promise<OnlineCompilerRunResult> {
    const directory = mkdtempSync(path.join(tmpdir(), "ib-judge-"));
    const file = path.join(directory, language === "python" ? "main.py" : "main.cjs");
    writeFileSync(file, sourceCode);
    return new Promise((resolve) => {
      const child = spawn(language === "python" ? "python3" : process.execPath, [file], { cwd: directory, env: { PATH: process.env.PATH } });
      let output = "", error = "", timedOut = false;
      const timer = setTimeout(() => { timedOut = true; child.kill("SIGKILL"); }, 4000);
      child.stdout.on("data", (chunk) => (output += chunk));
      child.stderr.on("data", (chunk) => (error += chunk));
      child.stdin.on("error", () => {});
      child.stdin.end(stdin);
      child.on("close", (code) => {
        clearTimeout(timer);
        rmSync(directory, { recursive: true, force: true });
        const exit = timedOut ? 124 : code ?? 1;
        resolve({ status: exit === 0 ? "success" : "error", exit_code: exit, output, error, time: "0.01", memory: "1024" });
      });
    });
  }
};
