import { api } from "../../api.ts";
import type { Page, Submission } from "../../services/learning.ts";
import { readHistory, statusFrom, type SolveStatus } from "./model.ts";

/** The account's graded practice submissions, read in pages (up to 600). Interview submissions are not tied to a problem in the API. */
export async function loadPracticeStatus(): Promise<SolveStatus> {
  const { rows, complete } = await readHistory((n) => api<Page<Submission>>(`/practice/submissions?kind=SUBMIT&limit=100&page=${n}`));
  return statusFrom(rows, complete);
}
