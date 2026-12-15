# rating-v1.0 specification

Status: **implemented and tested locally** (unit tests, and database tests on a local PostgreSQL). **Not applied to Neon:** the migration
`20261218000000_rating_history_sources` is pending there, and nothing in this phase was deployed.

Code: `src/modules/intelligence/rating/engine.ts` (pure scoring and transition), `rating/benchmarks.ts` (benchmark tables),
`rating.service.ts` (evidence, transaction, idempotency). Tests: `test/rating.engine.test.ts`, `test/rating.db.test.ts`.

Two things are kept apart:

- **Performance Score `P`** (0 to 100): how well one *finished question* went.
- **User Rating**: the running number. `P` moves it through an Elo-style transition.

Behavioural signals and AI output are never inputs to either.

## 1. Performance Score

```
P = 0.45 C + 0.15 D + 0.10 T + 0.10 A + 0.08 R + 0.07 M + 0.05 G        every factor is 0..100
```

| Factor | Weight | Definition (as implemented) |
|---|---:|---|
| C Correctness | 45% | passed tests / total tests of the **best attempt**, times 100 |
| D Difficulty | 15% | Easy 30, Medium 65, Hard 100 when the best attempt passed at least 70% of tests, otherwise 0 |
| T Time efficiency | 10% | `min(100, expected time / actual time x 100)` for a solved question; 0 if unsolved |
| A Submission efficiency | 10% | failed graded submissions **before the first acceptance**: 0 gives 100, 1 gives 85, 2 gives 70, 3 gives 50, 4 or more gives 25; 0 if never accepted |
| R Runtime efficiency | 8% | `min(100, language benchmark / best accepted runtime x 100)`; 0 if unsolved |
| M Memory efficiency | 7% | `min(100, language benchmark / best accepted memory x 100)`; 0 if unsolved |
| G Debugging ability | 5% | share of the initial gap closed (below) |

`P` is rounded to two decimals. Each factor carries its value, weight, effective weight, contribution and a one-line explanation
(`GET /ratings/breakdown`).

### Evidence

- Only **graded SUBMITs** count: completed, not `INTERNAL_ERROR`. A RUN is never an attempt, and an internal error is not the
  candidate's attempt. Compilation and runtime errors are failed graded submissions.
- **Best attempt**, deterministically: highest pass rate; then an accepted one; then lower runtime (unmeasured last); then lower
  memory (unmeasured last); then the earlier submission. A later bad attempt cannot lower the result.
- "Accepted" means verdict `ACCEPTED` and every test passed.

### Interpretations the blueprint left open (please review)

1. **G** is "improvement in test-pass rate between failed attempts", measured as `(best later rate - first failed rate) / (1 - first failed rate)`,
   limited to 0..1. It is *not applicable* when there was no failed attempt (solved first try) or only one graded attempt (nothing to compare).
2. **A, T, R, M describe a working solution.** For a question that was never accepted they score 0 rather than being excluded, so a
   failing question cannot earn efficiency credit.
3. **D** uses the question's difficulty tier, not the gap between question and user rating. The gap is handled by the Elo transition.

### Missing benchmarks and unavailable evidence

A factor with no benchmark or no evidence is **excluded** and the remaining weights are scaled to sum to 1 (`effectiveWeight`).
Each excluded factor is listed in the breakdown (`unavailableFactors`, with its reason; `notApplicableFactors` for G).

| Situation | Result |
|---|---|
| No expected-time benchmark for the question | T unavailable |
| Time spent not measured (practice has no timer) | T unavailable |
| No runtime or memory benchmark for the language | R or M unavailable |
| Benchmark exists but the run recorded no measurement | R or M unavailable |

**No benchmark values exist yet and none were invented.** `rating/benchmarks.ts` ships empty tables with version
`benchmarks-none-v1`, so T, R and M are unavailable for every question today. In practice, `P` is currently computed from C, D, A and
(when applicable) G. To add benchmarks, fill the tables and change `BENCHMARK_VERSION`: the version is stored with every score.

Example, first-try Easy solution with nothing excluded but the three benchmarks: weights 0.45, 0.15, 0.10 become 0.643, 0.214, 0.143;
`P = 0.643 x 100 + 0.214 x 30 + 0.143 x 100 = 85`.

## 2. Rating transition: `elo-v1.0`

```
E     = 1 / (1 + 10 ^ ((questionRating - userRating) / 400))     expected score against this question
S     = P / 100                                                   actual score
raw   = K (S - E)                                                 K = 32
delta = round(raw), limited to -30 .. +30
after = userRating + delta, limited to 400 .. 3000
recorded delta = after - before
```

| Parameter | Value | Origin |
|---|---|---|
| Scale 400 | standard Elo logistic scale | convention |
| K = 32 | conventional Elo K-factor | **chosen by the implementer; to be calibrated.** It is a constant in `engine.ts` (`ELO.k`), and a change must bump `TRANSITION_VERSION` |
| Cap 30 | approved | decision 3 |
| 400 / 1200 / 3000 | minimum, start, maximum | decision 1 (unchanged) |

`questionRating` is the rating stored on the question (for interviews, the rating when it was selected). Because `S` is a score
between 0 and 1 and `E` is an expectation, solving a question above your rating moves you more than solving one below it, and a
failure on an easy question costs more than on a hard one. With K = 32 the cap of 30 binds only at the extremes.

No decay. No separate topic or company ratings.

## 2b. Repeating a practice question: `practice-improvement-v1.1`

Policy (approved): the first eligible completion sets the question's **baseline**; repeating it does not grant another update
automatically; a later attempt updates the rating only when its Performance Score improves by a meaningful threshold; each
improvement is idempotent and protected against duplicate sessions; every attempt and every history row is kept.

```
baseline      first finished practice attempt of the question, score P0: elo-v1.0 as above
improvement   allowed when P_new >= P_best + 10   (P_best = highest score already rated for this question)
              credit = round(K (P_new - P0) / 100)            cumulative credit owed at the new score, K = 32
              delta  = credit - credited_so_far               credited_so_far = sum of the improvement deltas already recorded
              delta limited to -30 .. +30, after limited to 400 .. 3000; the recorded delta is after - before
otherwise     no rating change and no history row; the attempts remain stored
```

**Rounding is done once, on the cumulative credit, never per step.** Rounding each increment separately loses credit: three
10-point improvements would earn round(3.2) three times = 9, while one 30-point improvement earns round(9.6) = 10. With the
cumulative rule the three steps credit 3, 3 and 4 = 10, so any chain of improvements totals exactly what one jump to the same
final score would. Unit tests check this on 200 generated chains, and a database test checks it on real history rows.

- The improvement credits only the gain over the baseline, because the expectation term was settled at the baseline.
- `credited_so_far` is the **recorded** deltas, so a step reduced by the +-30 limit or by a rating bound is made up by the next
  improvement and nothing is credited twice. (With K = 32 the 30 limit can only bind on a single 94-point-or-more jump.)
- Nothing owed (`credit - credited_so_far <= 0`) means no event.

- The improvement credits only the gain, because the expectation term was settled at the baseline. Credits across repeats therefore add up to
  what one attempt at the best score would have earned.
- **The threshold of 10 Performance Score points is the implementer's choice**, because the policy asked for "a defined meaningful
  threshold" without a value. It is the constant `PRACTICE_IMPROVEMENT.minImprovement` in `engine.ts`; changing it must bump the version.
  Please confirm or replace it.
- The threshold is measured against `P_best`, the best of all rated practice events for that question, so alternating good and bad attempts cannot farm credit.
- Practice and interview are separate sources: a question that was rated in an interview still gets its own practice baseline.
- With no benchmarks, a first-try Easy solution scores 85 and a solve after one failure about 84, so only a baseline that was weak
  (for example an unsolved session) can be improved by 10 or more. This will change when benchmarks exist.
- Each event records `reasons.practice`: `{ "kind": "BASELINE" }` or `{ "kind": "IMPROVEMENT", "baselineHistoryId": ... }`, and an
  improvement's `reasons.transition` shows the baseline and reference scores, the improvement, the cumulative credit, the amount credited before, and the threshold. `GET /ratings/breakdown` returns it as `practice`.
- A repeat that does not improve enough leaves **no history row**. It is visible only through the stored attempts
  (`GET /practice/submissions`). If you want a "considered, unchanged" row in the history for transparency, that is a small follow-up.

## 3. Tiers

| Rating | Tier |
|---|---|
| 400 to 999 | Beginner |
| 1000 to 1399 | Intermediate |
| 1400 to 1799 | Advanced |
| 1800 to 2299 | Expert |
| 2300 to 3000 | Elite |

A new user (1200) is Intermediate.

## 4. When a rating event happens

One event per **finished question**, from its best result across all graded submissions (for a repeated practice question, only when it improves, section 2b).

| Source | A question is finished when |
|---|---|
| Interview (Adaptive, Company, Stress) | it is accepted; or the candidate moves on (`next`); or the interview completes, is abandoned or expires |
| Practice | it is accepted; or its practice session ends or is abandoned. Its effect on the rating follows section 2b |

- A question with **no graded submission** is not rated (nothing to evaluate), including one that was only RUN.
- Contests do not change rating.
- **Acceptance finishes the question at once**, so later submissions to it change nothing.
- Abandoning an interview rates the questions that have graded submissions: leaving does not avoid the result.

### Idempotency and concurrency

- Interview events are unique on `interviewQuestionId`; practice events on `(userId, sourceType, sourceKey)` with
  `sourceKey = "<question slug>:<practice session id, or none>"`. A repeat returns `already_rated`.
- The user's row is locked (`SELECT ... FOR UPDATE`) inside the transaction, so two questions finishing together do not read the same
  rating. History and the user's new rating are written in the same transaction as the duplicate check.
- Practice events are keyed `"<slug>:<practice session id, or none>"`, so one session can rate a question at most once. Whether a
  later session changes the rating is decided by the improvement rule in section 2b, inside the same user-locked transaction, so two
  sessions finishing at the same moment are decided one after the other against the updated best score.
- Rating errors never fail a submission, a lifecycle change or a report. A question missed by a transient failure is rated when the
  interview report is first built.
- Interview mastery tables (topic, subtopic, pattern) update in the same transaction, once per finished question. **Practice does not
  update them.**

## 5. History

`UserRatingHistory` rows record: before, after, delta, `policyVersion` (`rating-v1.0`), `performanceScore`, `sourceType`
(`INTERVIEW_QUESTION` or `PRACTICE_QUESTION`), `sourceKey`, `questionSlug`, and `reasons` (the full breakdown and transition, with
formula, transition and benchmark versions).

Rows written before this implementation were calculated with a different formula that was also labelled `rating-v1.0`
(weights 0.40/0.20/0.15/0.10/0.05). They are **preserved unchanged**. The API reports them as `legacy-pre-v1.0` with no factor breakdown.

## 6. Migration `20261218000000_rating_history_sources`

Additive. Verified locally on a database that already held a legacy row.

- New enum `RatingSource`.
- `UserRatingHistory`: `interviewQuestionId` becomes optional (its unique index and RESTRICT foreign key are unchanged); new columns
  `sourceType` (default `INTERVIEW_QUESTION`), `sourceKey`, `questionSlug`, `performanceScore`.
- Unique index on `(userId, sourceType, sourceKey)`; check constraint `UserRatingHistory_source_consistent`.
- No existing row is modified, no rating is reset, nothing is dropped.
- Numbered after `20261217000000_add_platform_features`. The pre-existing collision between that name and
  `20261217000000_drop_open_interview_unique_index` on the other branch is **not** resolved here (not required for this phase).

**Before the migration is applied** the code still works against the old schema: interview ratings are written with the old columns,
history and reports read only old columns, and practice rating is skipped (`migration_pending`). Apply the migration first in any
deployment that should rate practice.

## 7. Verification (what was actually run)

| Check | Result |
|---|---|
| `tsc --noEmit` | passes |
| `npm run build` (backend) | passes |
| `rating.engine.test.ts` | 37 tests pass |
| Backend unit suite (`npm test`, excludes `*.db.test.ts`) | 116 passed, 2 skipped |
| DB suites on a fresh local PostgreSQL: `rating`, `lifecycle`, `api`, `schema`, `platform` | 58 passed across the five files (`rating.db.test.ts` has 16) |
| Migration on a local database with an existing legacy row | row preserved; constraint rejects an inconsistent row; no remaining Prisma diff for the table |

Not run: the frontend tests, live OnlineCompiler tests, anything against Neon.

## 8. Known limitations

- T, R and M are unavailable everywhere until benchmarks are provided.
- K is uncalibrated. Difficulty is reflected both in `D` and in the Elo expectation (as the approved design specifies).
- No Hard question is active, so `D = 100` has only been exercised in unit tests.
- The improvement threshold (10 points) and K are uncalibrated. A repeat that does not improve enough leaves no history row.
- Time efficiency for interviews uses recorded time on the question, including the running segment.
- Runtime and memory come from the judge's reported figures, which can be missing.
