import { practiceSubmit, type Outcome } from "../services/learning.ts";
import { send } from "./data.ts";
import type { Runner } from "./Workbench.tsx";

/** How code runs for one problem outside an interview: a program run, the visible tests, and an unrated graded submission. */
export function makeRunner(slug: string | undefined): Runner {
  return {
    program: ({ language, sourceCode, stdin }) => send<Outcome>("/execution/run", { language, sourceCode, stdin }),
    ...(slug && {
      tests: ({ language, sourceCode }: { language: string; sourceCode: string }) => send<Outcome>("/execution/run", { language, sourceCode, questionSlug: slug }),
      submit: ({ language, sourceCode, key }: { language: string; sourceCode: string; key: string }) => practiceSubmit(slug, undefined, { language, sourceCode, kind: "SUBMIT", idempotencyKey: key }),
    }),
  };
}
