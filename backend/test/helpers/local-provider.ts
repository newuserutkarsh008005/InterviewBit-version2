// Runs generated programs with the local python3 and node, in place of OnlineCompiler.
import { spawn, spawnSync } from "node:child_process";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import type { OnlineCompilerRunResult, SupportedLanguage } from "../../src/modules/execution/types.js";

export const hasRuntimes = spawnSync("python3", ["--version"]).status === 0;

const has = (command: string, args: string[]) => spawnSync(command, args).status === 0;
export const hasCompilers = has("g++", ["--version"]) && has("gcc", ["--version"]) && has("javac", ["-version"]);

function exec(command: string, args: string[], cwd: string, stdin: string, limitMs: number): Promise<{ code: number; output: string; error: string }> {
  return new Promise((resolve) => {
    const child = spawn(command, args, { cwd, env: { PATH: process.env.PATH } });
    let output = "", error = "", timedOut = false;
    const timer = setTimeout(() => { timedOut = true; child.kill("SIGKILL"); }, limitMs);
    child.stdout.on("data", (chunk) => (output += chunk));
    child.stderr.on("data", (chunk) => (error += chunk));
    child.stdin.on("error", () => {});
    child.stdin.end(stdin);
    child.on("close", (code) => { clearTimeout(timer); resolve({ code: timedOut ? 124 : code ?? 1, output, error }); });
  });
}

export const localProvider = {
  async run({ language, sourceCode, stdin }: { language: SupportedLanguage; sourceCode: string; stdin: string }): Promise<OnlineCompilerRunResult> {
    const directory = mkdtempSync(path.join(tmpdir(), "ib-judge-"));
    try {
      let run: { command: string; args: string[] };
      if (language === "python" || language === "javascript") {
        const file = path.join(directory, language === "python" ? "main.py" : "main.cjs");
        writeFileSync(file, sourceCode);
        run = { command: language === "python" ? "python3" : process.execPath, args: [file] };
      } else {
        // Compile like the provider would: a failure is reported on stderr with a non-zero exit and nothing on stdout.
        const file = path.join(directory, language === "java" ? "Main.java" : language === "cpp" ? "main.cpp" : "main.c");
        writeFileSync(file, sourceCode);
        const compile = language === "java" ? { command: "javac", args: ["Main.java"] }
          : language === "cpp" ? { command: "g++", args: ["-std=c++20", "-O1", "-o", "main", "main.cpp"] }
          : { command: "gcc", args: ["-O1", "-o", "main", "main.c", "-lm"] };
        const built = await exec(compile.command, compile.args, directory, "", 60_000);
        if (built.code !== 0) return { status: "error", exit_code: built.code, output: "", error: built.error, time: "0", memory: "0" };
        run = language === "java" ? { command: "java", args: ["-cp", directory, "Main"] } : { command: path.join(directory, "main"), args: [] };
      }
      const ran = await exec(run.command, run.args, directory, stdin, 8000);
      return { status: ran.code === 0 ? "success" : "error", exit_code: ran.code, output: ran.output, error: ran.error, time: "0.01", memory: "1024" };
    } finally {
      rmSync(directory, { recursive: true, force: true });
    }
  }
};
