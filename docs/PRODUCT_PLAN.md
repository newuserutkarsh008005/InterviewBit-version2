# InterviewBit: product plan and roadmap

> This is the original planning document, kept for its vision, rules and roadmap. Checkboxes below were not maintained as the project was built; the [README](../README.md) describes what exists today.

> **An adaptive coding-interview intelligence platform** that simulates
> technical interviews, measures coding ability, identifies skill gaps,
> and helps candidates prepare for specific companies and pressure
> situations.

## 1. Vision

InterviewBit is not another static coding-question website. It combines
three products in sequence:

1.  **Coding platform** --- reliable question bank, editor, execution,
    and evaluation.
2.  **Interview simulator** --- realistic interview sessions with
    adaptive question selection.
3.  **Interview intelligence platform** --- rating, mastery, company
    readiness, stress analytics, AI assistance, and eventually
    data-driven personalization.

The platform should answer: - What can a candidate solve today? - Which
topics, subtopics, and patterns are strong or weak? - How ready are they
for a specific company's interviews? - How do they perform under time
pressure? - What should they practise next, and why?

## 2. Non-Negotiable Project Rules

### 2.1 Free-tier-only deployment --- mandatory

> **NON-NEGOTIABLE: Every deployed component and external service must
> operate on a genuine free plan/free tier. Paid hosting, paid add-ons,
> paid API plans, paid database tiers, paid upgrades, usage-based
> billing, and services that can silently incur charges are
> prohibited.**

This rule applies to every phase and feature, including frontend
hosting, backend hosting, database, authentication, code execution, AI
APIs, storage, email, analytics, and monitoring.

-   Verify the current free-plan terms and quotas before adopting any
    provider.
-   A free trial or temporary credit is not a free tier.
-   Do not enable billing, paid overages, automatic upgrades, or paid
    add-ons.
-   If a free tier is unavailable, exhausted, discontinued, or
    inadequate, stop and propose a genuinely free alternative or
    local/self-hosted option.
-   Design around cold starts, sleeping services, bandwidth, build
    minutes, storage, database limits, and execution quotas.
-   Keep local development usable without a paid cloud dependency.
-   Never commit secrets, API keys, database credentials, or private
    signing keys.
-   Document each provider's free limits, risks, and fallback.
-   Do not promise unlimited execution, production-grade uptime, or
    capabilities that free infrastructure cannot provide.

**If a feature cannot be delivered within this constraint, defer it or
redesign it. Never silently break this rule.**

### 2.2 Engineering principles

-   Start with a modular monolith, not microservices.
-   Build one complete vertical slice before expanding.
-   Correctness and trustworthy evaluation take priority over
    gamification.
-   Keep submissions and evaluation history immutable.
-   Make ratings and recommendations explainable and versioned.
-   Keep hidden tests and private question metadata server-side.
-   Treat behavioural signals as indicators, never proof of cheating.
-   Use AI as assistance, not as the source of truth for code verdicts.
-   Isolate arbitrary code execution from the main API.
-   Measure real bottlenecks before adding infrastructure.

## 3. Interview Modes

### Adaptive Mode

**Goal: overall coding skill and improvement.**

-   Select questions using current rating, performance, mastery, and
    question history.
-   Keep topic rarity separate from question difficulty.
-   Start with common topics; introduce rarer topics as skill improves.
-   Keep difficulty broadly near the candidate's rating range.
-   Randomize among eligible questions to reduce predictability.
-   Track `Topic → Subtopic → Pattern`.
-   Diagnose weaknesses at the most specific supported level. For
    example, strong 1D DP and weak 2D DP should not be collapsed into
    "weak DP".

### Company Mode

**Goal: company-specific interview readiness.**

-   Tag questions with companies.
-   Maintain company frequency scores for topics, subtopics, and
    patterns.
-   Combine company relevance with candidate weaknesses, difficulty fit,
    and question history.
-   Track readiness separately for each company.
-   Show the evidence and freshness behind company-frequency estimates;
    never imply that they guarantee future questions.

### Stress Mode

**Goal: performance under time pressure.**

-   Use configurable timed sessions (for example, 45 minutes).
-   Prioritize weak areas while measuring correctness, speed, debugging,
    and recovery.
-   Evaluate performance after failed attempts and near deadlines.
-   Potential metrics: Pressure Score, Recovery Score, Clutch Score, and
    Panic Score.
-   Signals may include remaining time, idle time, submission frequency,
    focus changes, and recovery after errors.
-   Tab switches and copy/paste are behavioural signals only, not proof
    of misconduct.

## 4. Core Candidate Journey

1.  Sign in.
2.  Select Adaptive, Company, or Stress Mode.
3.  Create an interview session and select a question.
4.  Start the timer.
5.  Read the prompt and code in Monaco Editor.
6.  Run visible/custom tests or submit for evaluation.
7.  Backend sends code to OnlineCompiler.
8.  Normalize the execution result into a consistent verdict.
9.  Evaluate performance and update rating/mastery transactionally.
10. Select the next question using the updated candidate state.
11. Generate an interview report with strengths, weaknesses, and next
    steps.

## 5. Complete Product Roadmap

### Phase 0 --- Foundation and Scope

-   [ ] Freeze V1 scope and acceptance criteria.
-   [ ] Establish repository structure, coding standards, environment
    configuration, and contribution rules.
-   [ ] Set up React + Vite + TypeScript.
-   [ ] Set up Node.js + Express + TypeScript.
-   [ ] Set up PostgreSQL + Prisma.
-   [ ] Integrate Passport.js Google OAuth 2.0 / OIDC.
-   [ ] Add validation, structured logging, error handling, and health
    checks.
-   [ ] Document local setup, secrets policy, and free-tier deployment
    constraints.

### Phase 1 --- Question Intelligence

-   [ ] Build Topic, Subtopic, and Pattern taxonomy.
-   [ ] Store title, slug, statement, constraints, difficulty, rating,
    rarity, adaptive weight, and status.
-   [ ] Store expected complexity, acceptable approaches, concepts,
    prerequisites, common mistakes, and edge-case concepts.
-   [ ] Store interviewer intent, skills evaluated, likely failure
    modes, and difficulty dimensions.
-   [ ] Add company tags and company-frequency metadata.
-   [ ] Add visible and hidden test cases.
-   [ ] Organize hidden tests into normal, edge, boundary, corner,
    stress, and random categories.
-   [ ] Seed an initial curated question bank (target discussed:
    approximately 300 questions).
-   [ ] Build admin create/edit/review/publish/archive workflows.
-   [ ] Validate taxonomy parent-child consistency.
-   [ ] Keep hidden tests and private metadata inaccessible to
    candidates.
-   [ ] Review licensing/copyright before publishing third-party problem
    statements.

### Phase 2 --- Coding Workspace and Execution

-   [ ] Integrate Monaco Editor.
-   [ ] Choose a manageable initial set of programming languages.
-   [ ] Add language selection, starter code, custom input, Run, and
    Submit.
-   [x] Integrate OnlineCompiler through the backend.
-   [ ] Add execution orchestration, polling/queueing, retries, and
    timeout handling.
-   [ ] Normalize verdicts: Accepted, Wrong Answer, Compilation Error,
    Runtime Error, Time Limit Exceeded, Memory Limit Exceeded, Internal
    Error.
-   [ ] Capture runtime, memory, passed/total tests, compiler output,
    stderr, stdout, and diagnostics.
-   [ ] Translate execution outcomes into useful explanations.
-   [ ] Map post-execution diagnostics to Monaco markers where possible.
-   [ ] Isolate arbitrary code execution with CPU, memory, time,
    filesystem, and network restrictions.
-   [ ] Add rate limits and execution monitoring.

### Phase 3 --- Interview Session Engine

-   [ ] Implement create, start, pause/resume if supported, complete,
    abandon, and expiry lifecycle.
-   [ ] Implement the three initial modes.
-   [ ] Track question sequence and per-question status.
-   [ ] Track time spent, attempts, and final outcome.
-   [ ] Build interview workspace: prompt, editor, timer, test results,
    and progress.
-   [ ] Persist session state across refreshes and temporary network
    failures.
-   [ ] Keep server-side timing and session state authoritative.
-   [ ] Generate a report at interview completion.

### Phase 4 --- Rating and Skill Mastery

-   [ ] Define baseline rating and bounded rating updates.
-   [ ] Update rating after every evaluated question.
-   [ ] Keep difficulty and topic rarity separate.
-   [ ] Evaluate correctness, difficulty, optimization, speed, attempts,
    debugging, and selected behavioural signals.
-   [ ] Make correctness the dominant signal.
-   [ ] Reward correct brute-force solutions while distinguishing
    optimization quality.
-   [ ] Convert performance score into a bounded rating delta.
-   [ ] Track topic, subtopic, and pattern mastery.
-   [ ] Track attempts, solved count, success rate, average time,
    average attempts, and skill dimensions.
-   [ ] Preserve rating history and calculation reasons.
-   [ ] Version rating policies.
-   [ ] Use transactions and idempotency to prevent duplicate rating
    updates.

Initial V1 scoring weights discussed (hypotheses to calibrate, not
validated facts):

  Dimension        Initial weight
  -------------- ----------------
  Correctness                 40%
  Difficulty                  20%
  Optimization                15%
  Speed                       10%
  Attempts                     5%
  Debugging                    5%
  Behaviour                    5%

### Phase 5 --- Adaptive Question Selection

-   [ ] Filter by publication status, mode, rating fit, and prior
    exposure.
-   [ ] Use topic rarity to control breadth.
-   [ ] Use mastery to find weak subtopics and patterns.
-   [ ] Avoid repeatedly serving the same question.
-   [ ] Store an explainable selection reason.
-   [ ] Balance exploration with targeted practice.
-   [ ] Handle sparse data and noisy early ratings safely.

### Phase 6 --- Company Readiness

-   [ ] Build company profiles.
-   [ ] Track company question tags and topic/subtopic/pattern
    frequency.
-   [ ] Record sources and freshness of company data.
-   [ ] Calculate readiness from relevant mastery and performance.
-   [ ] Display strengths, gaps, and recommended preparation.
-   [ ] Avoid guaranteeing what a company will ask.

### Phase 7 --- Stress and Behavioural Analytics

-   [ ] Add transparent, opt-in collection of relevant session events.
-   [ ] Track focus changes, idle time, code changes, submissions,
    hints, and remaining time where appropriate.
-   [ ] Define formulas before displaying Pressure, Recovery, Clutch, or
    Panic metrics.
-   [ ] Distinguish observed events from inferred mental states.
-   [ ] Explain what is collected and why.
-   [ ] Test fairness, false positives, and accessibility impacts.

### Phase 8 --- Dashboards and Reports

-   [ ] Candidate dashboard with rating trend and interview history.
-   [ ] Topic/subtopic/pattern mastery visualizations.
-   [ ] Company readiness dashboard.
-   [ ] Stress performance dashboard.
-   [ ] Per-interview question-by-question analysis.
-   [ ] Evidence-based strengths and weaknesses.
-   [ ] Recommendations linked to specific skills and questions.
-   [ ] Question analytics: attempts, solve rate, average time, common
    errors, empirical difficulty.
-   [ ] Exportable reports only if they fit the free-tier rule.

### Phase 9 --- AI Interview Intelligence

-   [ ] AI explanations for compiler/runtime/wrong-answer feedback.
-   [ ] AI code review for readability, risks, and complexity.
-   [ ] Interviewer personas: friendly, neutral, strict, FAANG-style,
    startup-style.
-   [ ] AI-generated report narratives grounded in measured data.
-   [ ] AI question generation as a draft workflow requiring human
    review.
-   [ ] Optional hints with usage tracked in evaluation.
-   [ ] Deterministic execution remains the source of truth for
    correctness.
-   [ ] Put AI providers behind an adapter so a free alternative can
    replace an unavailable service.
-   [ ] Paid model/API access must never become a deployment
    requirement.

### Phase 10 --- Advanced Interview Types

-   [ ] System Design interviews and structured submissions.
-   [ ] Behavioural interviews and answer evaluation.
-   [ ] Voice-based mock interviews and transcripts.
-   [ ] Multi-round interview journeys.
-   [ ] Recording and replay with explicit consent and feasible free
    storage.
-   [ ] AI interviewer follow-up questions.
-   [ ] Specialized reports for each interview type.

### Phase 11 --- Personalization and Machine Learning

-   [ ] Collect sufficient, high-quality, consented data before
    training.
-   [ ] Estimate latent skill separately from visible rating.
-   [ ] Calibrate question difficulty from observed outcomes.
-   [ ] Predict success probability and likely solving time.
-   [ ] Predict weaknesses and recommend practice sequences.
-   [ ] Improve company-readiness estimates.
-   [ ] Log model version, features, predictions, and outcomes.
-   [ ] Measure prediction error against simple baselines.
-   [ ] Learn weights only when data volume and quality justify it.
-   [ ] Keep deterministic fallbacks.
-   [ ] Monitor bias, drift, calibration, and explainability.

### Phase 12 --- Community and Ecosystem

-   [ ] Practice contests and structured challenges.
-   [ ] Study groups and progress sharing.
-   [ ] Peer mock interviews.
-   [ ] Optional public profiles and achievements.
-   [ ] University/placement-cell portals.
-   [ ] Employer assessment portals.
-   [ ] Cohort analytics with appropriate access controls.

### Phase 13 --- Scale and Operational Maturity

-   [ ] Keep APIs stateless where practical.
-   [ ] Scale execution workers independently.
-   [ ] Introduce Redis/BullMQ only when justified and only if a free
    option meets requirements.
-   [ ] Use a transactional outbox before adopting a separate
    event-streaming platform.
-   [ ] Make consumers idempotent.
-   [ ] Separate submission records from execution-job lifecycle as load
    grows.
-   [ ] Add indexes based on measured query patterns.
-   [ ] Consider read replicas or analytics storage only when justified
    and free-tier-compatible.
-   [ ] Add observability, backup/restore procedures, and incident
    runbooks.
-   [ ] Extract services only when independent scaling/team ownership
    justifies it.
-   [ ] Avoid premature Kubernetes, Kafka, sharding, and multi-region
    complexity.

## 6. Technical Architecture

### V1 stack

  Layer            Technology
  ---------------- ----------------------------------------
  Frontend         React + Vite + TypeScript
  Styling/UI       Tailwind CSS + shadcn/ui
  Editor           Monaco Editor
  Charts           Recharts
  Backend          Node.js + Express + TypeScript
  API              REST
  Database         PostgreSQL
  ORM              Prisma
  Authentication   Passport.js + Google OAuth 2.0 / OIDC
  Code execution   OnlineCompiler
  Deployment       Free-tier services only
  Queue/cache      Defer until required; free option only
  Monitoring       Free-tier or self-hosted only

OnlineCompiler is the current execution provider. Verify current quotas
and terms before enabling execution in a deployed environment.

### Initial architecture

``` text
React + Vite Client
        |
     HTTPS/REST
        |
Node.js + Express API
        |
        +---- Passport.js / Google OIDC + JWT verification
        |
        +---- Prisma ---- PostgreSQL
        |
        +---- Interview / Rating / Selection modules
        |
        +---- Execution orchestration
                    |
              OnlineCompiler
                    |
              Execution result
                    |
             Verdict + Evaluation
                    |
              +-----+-----+
              |           |
          Rating/Mastery  Next Question
              |
          Interview Report
```

Start with a modular monolith. Never execute untrusted candidate code
inside the main API process.

### Suggested backend structure

``` text
backend/
  src/
    config/
    middleware/
    modules/
      auth/
      users/
      questions/
      taxonomy/
      companies/
      interviews/
      submissions/
      execution/
      rating/
      mastery/
      recommendations/
      reports/
      analytics/
      admin/
    jobs/
    utils/
    app.ts
    server.ts
```

### Suggested frontend structure

``` text
frontend/
  src/
    app/
    components/
    features/
      auth/
      dashboard/
      questions/
      interview/
      editor/
      reports/
      company-readiness/
      stress-analytics/
      admin/
    hooks/
    lib/
    services/
    types/
```

## 7. Data Model Overview

The following is the V1 domain blueprint. It is not a claim that a final
Prisma schema has already been validated.

**Identity and taxonomy** - `User` - `Topic` - `Subtopic` - `Pattern`

**Question and company intelligence** - `Question` -
`QuestionTestCase` - `Company` - `CompanyQuestion` -
`CompanyTopicFrequency` - `CompanyPatternFrequency`

**Interview and execution** - `Interview` - `InterviewQuestion` -
`CodeSubmission` - `BehaviorEvent`

**Candidate intelligence** - `UserTopicMastery` -
`UserSubtopicMastery` - `UserPatternMastery` - `UserRatingHistory` -
`CompanyReadiness` - `Report`

**Question analytics** - `QuestionAnalytics`

**Possible later entities --- defer until needed** - `InterviewRound`,
`AIInterviewSession`, `AIInterviewMessage`, `VoiceTranscript`,
`CodeReview`, `Recommendation`, `QuestionVariant`,
`QuestionGenerationJob`, `SystemDesignSubmission`, `BehavioralAnswer`,
`Experiment`, `ModelVersion`, `PredictionLog`, `AuditLog`,
`Notification`, `Subscription`.

### Data integrity rules

-   Keep `Question`, `InterviewQuestion`, and `CodeSubmission` separate.
-   Keep canonical submissions in PostgreSQL.
-   Treat mastery/readiness/analytics as derived aggregates rebuildable
    from source records.
-   Never return hidden tests through candidate-facing APIs.
-   Validate taxonomy parent-child consistency in application logic.
-   Update rating, history, and mastery transactionally.
-   Store rating-policy/model versions.
-   Make event consumers idempotent.

## 8. Security, Privacy, and Trust

-   Verify Passport.js tokens on protected backend routes.
-   Store provider identity, not user passwords.
-   Authorize every user-owned resource.
-   Keep secrets out of source control and frontend bundles.
-   Restrict code execution CPU, memory, runtime, filesystem, and
    network.
-   Rate-limit authentication, submissions, and expensive endpoints.
-   Keep hidden tests and answer keys server-side.
-   Validate and sanitize input.
-   Audit sensitive admin actions.
-   Explain behavioural data collection and provide appropriate
    controls.
-   Require consent for recordings and voice transcripts.
-   Define retention and deletion policies before collecting extensive
    user data.

## 9. Free-Tier Deployment Governance

Before adopting any service, document:

  -----------------------------------------------------------------------
  Required field                      What to verify
  ----------------------------------- -----------------------------------
  Provider/service                    Exact service and purpose

  Free plan                           Genuine free tier, not trial
                                      credits

  Quotas                              Compute, requests, bandwidth,
                                      storage, builds, database limits

  Sleep/cold starts                   Whether the service sleeps and
                                      expected impact

  Billing risk                        Card requirement, overages,
                                      automatic upgrades

  Data policy                         Backups, retention, export,
                                      deletion

  Fallback                            Another free provider or
                                      local/self-hosted option

  Review date                         Date the free-plan terms were last
                                      checked
  -----------------------------------------------------------------------

If a service stops meeting the rule: 1. Do not upgrade to paid. 2.
Disable or limit the affected feature if necessary. 3. Evaluate a
genuinely free replacement. 4. Prefer local/self-hosted development
where practical. 5. Update this README with the decision and
limitations.

Local development must remain possible without paid cloud services. Free
tiers may sleep or impose quotas; communicate these limitations
honestly.

## 10. Testing and Quality

-   Unit-test rating calculations, selection rules, taxonomy validation,
    and verdict mapping.
-   Integration-test auth, database transactions, interview lifecycle,
    and OnlineCompiler orchestration.
-   Test hidden-test isolation and authorization boundaries.
-   Test timeouts, memory limits, malformed code, duplicate submissions,
    retries, and provider failures.
-   Test idempotency so duplicate callbacks cannot award rating twice.
-   Add end-to-end tests for the candidate journey.
-   Test cold starts and quota exhaustion.
-   Keep fixtures separate from production question data.

## 11. Product and Operational Metrics

-   Interview completion rate.
-   Solve rate by difficulty and taxonomy.
-   Rating progression and volatility.
-   Topic/subtopic/pattern mastery progression.
-   Time-to-solve and attempt count.
-   Optimization quality.
-   Company-readiness progression.
-   Stress-mode correctness and recovery.
-   Recommendation usefulness.
-   Execution failure rate and latency.
-   Usage against free-tier quotas.

## 12. Delivery Milestones

  Milestone   Expected outcome
  ----------- ----------------------------------------------------------------
  M1          Scope, repository, local setup, architecture, free-tier policy
  M2          Auth, PostgreSQL, Prisma, validated core schema
  M3          Taxonomy, question metadata, tests, seed pipeline
  M4          Monaco workspace and OnlineCompiler execution
  M5          Interview lifecycle and question sequencing
  M6          Rating, rating history, mastery
  M7          Adaptive Mode
  M8          Company Mode and readiness
  M9          Stress Mode and transparent behavioural signals
  M10         Dashboards and reports
  M11         AI assistance and advanced interview types
  M12         ML personalization, community, B2B, measured scaling

Dates should be assigned only after estimating the work. Do not begin
all phases at once.

## 13. V1 Definition of Done

-   [ ] Candidate can sign in securely.
-   [ ] Candidate can start an interview.
-   [ ] The system serves a published question.
-   [ ] Candidate can write and run code.
-   [ ] Code is executed in an isolated environment.
-   [ ] Candidate receives a reliable verdict and useful feedback.
-   [ ] Candidate can complete a question and move forward.
-   [ ] Rating updates exactly once per evaluated question.
-   [ ] Basic topic/subtopic/pattern progress is visible.
-   [ ] Candidate can finish an interview and view a basic report.
-   [ ] The application runs locally without requiring a paid service.
-   [ ] Every deployed dependency satisfies the free-tier-only rule.

## 14. Immediate Next Steps

1.  Freeze the first-release scope.
2.  Confirm free-tier-compatible providers and document their limits.
3.  Finalize and validate the V1 Prisma schema.
4.  Create local development setup and health-check endpoints.
5.  Implement authentication and user persistence.
6.  Build taxonomy and seed a small, verified question set.
7.  Complete one vertical slice: select question → edit code → execute →
    evaluate → update rating → show result.
8.  Expand the question bank and add remaining modes only after the
    slice is stable.

## 15. Decision Log

  Decision               Current direction
  ---------------------- -------------------------------------------------------
  Product identity       Adaptive coding-interview intelligence platform
  Initial architecture   Modular monolith
  Frontend               React + Vite + TypeScript
  Backend                Node.js + Express + TypeScript
  Database               PostgreSQL
  ORM                    Prisma
  Authentication         Passport.js + Google OAuth 2.0 / OIDC
  Editor                 Monaco
  Execution              OnlineCompiler
  Initial modes          Adaptive, Company, Stress
  Mastery hierarchy      Topic → Subtopic → Pattern
  Rating                 Updated after each evaluated question
  Deployment             **Free-tier only; no paid services or upgrades**
  Scaling                Measure first; add infrastructure only when justified

## 16. Scope Discipline

This document combines the current product direction and proposed future
roadmap. It does not mean every feature belongs in V1. Prioritize
reliability, correctness, security, and learning value. Defer advanced
AI, voice, system design, ML, community, B2B, and large-scale
infrastructure until the core coding-interview loop works end to end
within the free-tier constraint.
