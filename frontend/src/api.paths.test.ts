// Vercel's /api rewrite does not proxy a path that ends in "/": the browser gets the web page for GET and a 405 for POST, and the request never
// reaches the backend. So no API call may end in a slash. This reads the source, because the paths are built in many places.
import { readdirSync, readFileSync, statSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";

const root = path.resolve(import.meta.dirname);
const files = (dir: string): string[] => readdirSync(dir).flatMap((name) => {
  const full = path.join(dir, name);
  return statSync(full).isDirectory() ? files(full) : /\.(ts|tsx)$/.test(name) && !/\.test\./.test(name) ? [full] : [];
});

describe("API paths", () => {
  it("never end in a trailing slash", () => {
    const bad: string[] = [];
    for (const file of files(root)) {
      readFileSync(file, "utf8").split("\n").forEach((line, i) => {
        // api(...), request(...), send(...), post(...), get(...) with a path literal or template whose last character before the quote is "/"
        if (/\b(api|request|send|post|get)\s*(<[^>]*>)?\s*\(\s*[`"'](\/|\$\{base\})[^`"']*\/[`"']/.test(line) || /\b(api|request)\s*(<[^>]*>)?\s*\(\s*`\$\{[a-zA-Z]+\}\/`/.test(line)) bad.push(`${path.relative(root, file)}:${i + 1}`);
      });
    }
    expect(bad).toEqual([]);
  });
});
