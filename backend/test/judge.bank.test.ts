// Every question's own reference solutions, through the real harness and comparison, in both languages.
import { describe, expect, it } from "vitest";
import { judge } from "../src/modules/execution/judge.js";

// Reference solutions are stored for Python and JavaScript only; C, C++ and Java are covered by judge.native.test.ts.
const JUDGED_LANGUAGES = ["python", "javascript"] as const;
import { bank, testsOf } from "./helpers/bank.js";
import { hasRuntimes, localProvider } from "./helpers/local-provider.js";

describe.skipIf(!hasRuntimes)("question bank judging", () => {
  for (const language of JUDGED_LANGUAGES) {
    it(`accepts the ${language} reference solution of every question`, async () => {
      const failures: string[] = [];
      let executed = 0;
      for (let start = 0; start < bank.length; start += 8) {
        await Promise.all(bank.slice(start, start + 8).map(async (question) => {
          const result = await judge(localProvider, { language, sourceCode: question.referenceSolution[language], question, tests: testsOf(question) });
          executed += result.total;
          if (result.verdict !== "Accepted") {
            const bad = result.tests.find((test) => test.verdict !== "Accepted")!;
            const expected = testsOf(question).find((test: any) => test.position === bad.position).expected;
            failures.push(`${question.slug}: ${result.passed}/${result.total} test ${bad.position} ${bad.verdict} got=${JSON.stringify(bad.actual) ?? bad.error ?? result.stderr.slice(-200)} want=${JSON.stringify(expected)}`);
          }
        }));
      }
      console.log(`${language}: ${bank.length} questions, ${executed} test executions, ${failures.length} failing`);
      expect(failures.sort()).toEqual([]);
    }, 180_000);
  }
});
