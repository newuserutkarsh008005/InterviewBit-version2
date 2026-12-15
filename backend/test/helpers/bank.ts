import { readdirSync, readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

const directory = fileURLToPath(new URL("../../../question/", import.meta.url));
export const bank: any[] = readdirSync(directory).filter((name) => name.endsWith(".json"))
  .flatMap((name) => JSON.parse(readFileSync(directory + name, "utf8")));
export const bySlug = (slug: string) => bank.find((record) => record.slug === slug);
export const testsOf = (record: any) => record.testCases.map((test: any, index: number) => ({
  position: test.position ?? index + 1, args: test.args ?? test.input, expected: test.expected ?? test.expectedOutput, isHidden: test.isHidden !== false
}));
