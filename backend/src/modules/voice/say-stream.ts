/*
 * The interviewer's reply arrives as JSON being written: {"moveOn": ..., "say": "...", "note": "..."}. This follows it as it grows,
 * so the words of "say" can be spoken before the rest has been written. It reads only; the finished text is validated separately.
 */
export class SayStream {
  private raw = "";
  private readPoint = -1; // where the characters of "say" begin
  private said = "";
  private done = false;

  /** Everything received so far. */
  get text() { return this.raw; }

  push(chunk: string) { this.raw += chunk; this.read(); }

  /** true or false once the model has written its moveOn value, otherwise undefined. */
  get moveOn(): boolean | undefined {
    const match = /"moveOn"\s*:\s*(true|false)/.exec(this.raw);
    return match ? match[1] === "true" : undefined;
  }

  /** All of "say" written so far, decoded. */
  get say() { return this.said; }
  get finished() { return this.done; }

  private read() {
    if (this.readPoint < 0) {
      const start = /"say"\s*:\s*"/.exec(this.raw);
      if (!start) return;
      this.readPoint = start.index + start[0].length;
    }
    let i = this.readPoint;
    let out = this.said;
    while (i < this.raw.length && !this.done) {
      const c = this.raw[i]!;
      if (c === '"') { this.done = true; i++; break; }
      if (c !== "\\") { out += c; i++; continue; }
      const next = this.raw[i + 1];
      if (next === undefined) break; // the escape is not complete yet
      if (next === "u") {
        const hex = this.raw.slice(i + 2, i + 6);
        if (hex.length < 4) break;
        out += String.fromCharCode(parseInt(hex, 16)); i += 6; continue;
      }
      out += ({ n: "\n", t: "\t", r: "\r", b: "\b", f: "\f" } as Record<string, string>)[next] ?? next; i += 2;
    }
    this.readPoint = i; this.said = out;
  }
}

/** Splits off the complete sentences at the start of `text`; `rest` is the unfinished tail. */
export function takeSentences(text: string): { sentences: string[]; rest: string } {
  const sentences: string[] = [];
  let start = 0;
  const boundary = /[.!?]+["')\]]*\s+/g;
  for (let m = boundary.exec(text); m; m = boundary.exec(text)) {
    const end = m.index + m[0].length;
    const piece = text.slice(start, end).trim();
    if (piece) sentences.push(piece);
    start = end;
  }
  return { sentences, rest: text.slice(start) };
}
