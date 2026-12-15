/* npm run docs: writes docs/openapi.yaml and docs/API_CATALOG.md from the specification in openapi.ts. */
import { readFileSync, writeFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { openApiDocument, operations, toYaml } from "./openapi.js";

const docs = (name: string) => fileURLToPath(new URL(`../../../docs/${name}`, import.meta.url));

export function catalogTables() {
  return [...new Set(operations.map((op) => op.tag))].map((tag) => [
    `### ${tag}`,
    "",
    "| Method | Path (under `/api/v1`) | Sign-in | CSRF | Input | Success | Errors |",
    "|---|---|---|---|---|---|---|",
    ...operations.filter((op) => op.tag === tag).map((op) => {
      const detail = openApiDocument.paths[op.path]![op.method];
      const input = [...Object.keys(op.query ?? {}).map((key) => `?${key}`), ...Object.keys(op.body?.properties ?? {}).map((key) => op.body!.required?.includes(key) ? key : `${key}?`)].join(", ");
      const errors = Object.keys(detail.responses).filter((code) => Number(code) >= 400).join(" ");
      return `| ${op.method.toUpperCase()} | \`${op.path}\` | ${op.auth ? "yes" : "no"} | ${op.csrf ? "yes" : "no"} | ${input || "none"} | ${op.status ?? 200}: ${op.summary} | ${errors || "none"} |`;
    }),
    ""
  ].join("\n")).join("\n");
}

writeFileSync(docs("openapi.yaml"), toYaml(openApiDocument));
const preamble = readFileSync(docs("API_CATALOG.preamble.md"), "utf8");
writeFileSync(docs("API_CATALOG.md"), `${preamble}\n## Endpoint inventory (${operations.length})\n\n${catalogTables()}`);
console.log(`Documented ${operations.length} operations`);
