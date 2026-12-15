export const EXTENSION: Record<string, string> = { python: "py", javascript: "js", cpp: "cpp", c: "c", java: "java" };

const DECLARATION: Record<string, RegExp> = {
  python: /^(\s*)(?:async\s+)?(def|class)\s+([A-Za-z_]\w*)/,
  javascript: /^(\s*)(?:export\s+)?(?:async\s+)?(?:function\s*\*?\s*([A-Za-z_$][\w$]*)|class\s+([A-Za-z_$][\w$]*)|(?:const|let|var)\s+([A-Za-z_$][\w$]*)\s*=\s*(?:async\s*)?(?:function|\([^)]*\)\s*=>|[A-Za-z_$][\w$]*\s*=>))/,
  java: /^(\s*)(?:public|private|protected|static|final|\s)*(?:class|interface|enum)\s+([A-Za-z_]\w*)|^(\s*)(?:public|private|protected|static|final|\s)+[\w<>\[\],\s]+\s+([A-Za-z_]\w*)\s*\([^;]*$/,
  cpp: /^(\s*)(?:class|struct)\s+([A-Za-z_]\w*)|^(\s*)[\w:<>*&\s]+\s+([A-Za-z_]\w*)\s*\([^;]*\)\s*(?:const\s*)?\{?\s*$/,
};
DECLARATION.c = DECLARATION.cpp!;

/** The function or class containing `line` (1-based), found by scanning upward for a declaration. Null at top level. */
export function enclosingSymbol(code: string, line: number, language: string): string | null {
  const pattern = DECLARATION[language];
  if (!pattern) return null;
  const lines = code.split("\n");
  const start = Math.min(line, lines.length) - 1;
  const indentOf = (text: string) => /^\s*/.exec(text)![0].length;
  // in Python a block ends when indentation returns to the declaration's level, so a top-level line is not inside the function above it
  let here = indentOf(lines[start] ?? "");
  if (language === "python" && !(lines[start] ?? "").trim()) here = Infinity;
  for (let i = start; i >= 0; i--) {
    const match = pattern.exec(lines[i]!);
    if (!match) continue;
    if (language === "python" && i !== start && indentOf(lines[i]!) >= here) continue;
    const name = match.slice(1).filter((part, index) => part && !/^\s*$/.test(part) && (language === "python" ? index === 2 : true)).pop();
    if (name && /^[A-Za-z_$]/.test(name)) return name;
  }
  return null;
}

export type RuntimeMarker = { line: number; message: string };

/**
 * Error locations a program printed itself. Reads what the interpreter wrote (a Python traceback or a Node
 * stack), and returns nothing when there is no recognisable location.
 */
export function parseRuntimeErrors(output: string, language: string, lineCount: number): RuntimeMarker[] {
  const text = output.trim();
  if (!text) return [];
  const lines = text.split("\n").map((l) => l.trimEnd()).filter(Boolean);
  const inRange = (n: number) => Number.isInteger(n) && n >= 1 && n <= lineCount;
  if (language === "python") {
    const frames = [...text.matchAll(/File "[^"]*", line (\d+)/g)].map((m) => Number(m[1]));
    const line = frames.at(-1);
    const message = [...lines].reverse().find((l) => /^[A-Za-z_.]*(Error|Exception|Exit|Interrupt)\b/.test(l)) ?? lines.at(-1)!;
    return line !== undefined && inRange(line) ? [{ line, message }] : [];
  }
  if (language === "javascript") {
    const frame = /(?:\bat\s.*?\(|\bat\s|^|\s)[^\s():]*:(\d+):\d+\)?\s*$/m.exec(text) ?? /^[^\n]*:(\d+)\n/m.exec(text);
    const line = frame ? Number(frame[1]) : NaN;
    const message = lines.find((l) => /^\w*(Error|Exception)\b/.test(l)) ?? lines[0]!;
    return inRange(line) ? [{ line, message }] : [];
  }
  return [];
}
