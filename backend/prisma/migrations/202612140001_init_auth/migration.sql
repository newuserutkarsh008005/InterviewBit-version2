DO $$ BEGIN
  CREATE TYPE "UserRole" AS ENUM ('CANDIDATE', 'ADMIN', 'INSTITUTION', 'EMPLOYER');
EXCEPTION WHEN duplicate_object THEN NULL;
END $$;

DO $$ BEGIN
  CREATE TYPE "IdentityProvider" AS ENUM ('GOOGLE');
EXCEPTION WHEN duplicate_object THEN NULL;
END $$;

DO $$ BEGIN CREATE TYPE "Difficulty" AS ENUM ('EASY','MEDIUM','HARD'); EXCEPTION WHEN duplicate_object THEN NULL; END $$;
DO $$ BEGIN CREATE TYPE "QuestionStatus" AS ENUM ('DRAFT','PUBLISHED','ARCHIVED'); EXCEPTION WHEN duplicate_object THEN NULL; END $$;
DO $$ BEGIN CREATE TYPE "Rarity" AS ENUM ('COMMON','UNCOMMON','RARE'); EXCEPTION WHEN duplicate_object THEN NULL; END $$;
DO $$ BEGIN CREATE TYPE "TestCategory" AS ENUM ('NORMAL','EDGE','BOUNDARY','CORNER','STRESS','RANDOM'); EXCEPTION WHEN duplicate_object THEN NULL; END $$;
DO $$ BEGIN CREATE TYPE "InterviewStatus" AS ENUM ('CREATED','ACTIVE','PAUSED','COMPLETED','ABANDONED','EXPIRED'); EXCEPTION WHEN duplicate_object THEN NULL; END $$;
DO $$ BEGIN CREATE TYPE "InterviewQuestionStatus" AS ENUM ('PENDING','IN_PROGRESS','SOLVED','FAILED','SKIPPED'); EXCEPTION WHEN duplicate_object THEN NULL; END $$;
DO $$ BEGIN CREATE TYPE "Language" AS ENUM ('PYTHON','JAVASCRIPT'); EXCEPTION WHEN duplicate_object THEN NULL; END $$;
DO $$ BEGIN CREATE TYPE "SubmissionKind" AS ENUM ('RUN','SUBMIT'); EXCEPTION WHEN duplicate_object THEN NULL; END $$;
DO $$ BEGIN CREATE TYPE "SubmissionStatus" AS ENUM ('PENDING','RUNNING','COMPLETED','FAILED'); EXCEPTION WHEN duplicate_object THEN NULL; END $$;
DO $$ BEGIN CREATE TYPE "Verdict" AS ENUM ('ACCEPTED','WRONG_ANSWER','COMPILATION_ERROR','RUNTIME_ERROR','TIME_LIMIT_EXCEEDED','MEMORY_LIMIT_EXCEEDED','INTERNAL_ERROR'); EXCEPTION WHEN duplicate_object THEN NULL; END $$;

CREATE TABLE IF NOT EXISTS "User" (
  "id" UUID NOT NULL DEFAULT gen_random_uuid(),
  "authSubject" TEXT NOT NULL,
  "email" TEXT,
  "displayName" TEXT,
  "rating" INTEGER NOT NULL DEFAULT 1200,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "avatarUrl" TEXT,
  CONSTRAINT "User_pkey" PRIMARY KEY ("id")
);

ALTER TABLE "User" ADD COLUMN IF NOT EXISTS "role" "UserRole" NOT NULL DEFAULT 'CANDIDATE';
ALTER TABLE "User" ADD COLUMN IF NOT EXISTS "status" TEXT NOT NULL DEFAULT 'ACTIVE';
ALTER TABLE "User" ADD COLUMN IF NOT EXISTS "lastLoginAt" TIMESTAMP(3);

CREATE UNIQUE INDEX IF NOT EXISTS "User_authSubject_key" ON "User"("authSubject");
CREATE INDEX IF NOT EXISTS "User_email_idx" ON "User"("email");
CREATE INDEX IF NOT EXISTS "User_role_status_idx" ON "User"("role", "status");

CREATE TABLE IF NOT EXISTS "Identity" (
  "id" UUID NOT NULL DEFAULT gen_random_uuid(),
  "userId" UUID NOT NULL,
  "provider" "IdentityProvider" NOT NULL,
  "providerSubject" TEXT NOT NULL,
  "email" TEXT,
  "emailVerified" BOOLEAN NOT NULL DEFAULT false,
  "profileRaw" JSONB,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMP(3) NOT NULL,
  CONSTRAINT "Identity_pkey" PRIMARY KEY ("id")
);

CREATE TABLE IF NOT EXISTS "RefreshSession" (
  "id" UUID NOT NULL DEFAULT gen_random_uuid(),
  "userId" UUID NOT NULL,
  "familyId" TEXT NOT NULL,
  "tokenHash" TEXT NOT NULL,
  "ipAddress" TEXT,
  "userAgent" TEXT,
  "expiresAt" TIMESTAMP(3) NOT NULL,
  "revokedAt" TIMESTAMP(3),
  "replacedById" UUID,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMP(3) NOT NULL,
  CONSTRAINT "RefreshSession_pkey" PRIMARY KEY ("id")
);

CREATE TABLE IF NOT EXISTS "RevokedToken" (
  "id" UUID NOT NULL DEFAULT gen_random_uuid(),
  "userId" UUID NOT NULL,
  "tokenHash" TEXT NOT NULL,
  "expiresAt" TIMESTAMP(3) NOT NULL,
  "reason" TEXT NOT NULL,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "RevokedToken_pkey" PRIMARY KEY ("id")
);

DO $$ BEGIN
  ALTER TABLE "Identity" ADD CONSTRAINT "Identity_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;
EXCEPTION WHEN duplicate_object THEN NULL;
END $$;

DO $$ BEGIN
  ALTER TABLE "RefreshSession" ADD CONSTRAINT "RefreshSession_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;
EXCEPTION WHEN duplicate_object THEN NULL;
END $$;

DO $$ BEGIN
  ALTER TABLE "RevokedToken" ADD CONSTRAINT "RevokedToken_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;
EXCEPTION WHEN duplicate_object THEN NULL;
END $$;

CREATE UNIQUE INDEX IF NOT EXISTS "Identity_provider_providerSubject_key" ON "Identity"("provider", "providerSubject");
CREATE INDEX IF NOT EXISTS "Identity_userId_idx" ON "Identity"("userId");
CREATE UNIQUE INDEX IF NOT EXISTS "RefreshSession_tokenHash_key" ON "RefreshSession"("tokenHash");
CREATE INDEX IF NOT EXISTS "RefreshSession_userId_revokedAt_idx" ON "RefreshSession"("userId", "revokedAt");
CREATE INDEX IF NOT EXISTS "RefreshSession_familyId_revokedAt_idx" ON "RefreshSession"("familyId", "revokedAt");
CREATE INDEX IF NOT EXISTS "RefreshSession_expiresAt_idx" ON "RefreshSession"("expiresAt");
CREATE UNIQUE INDEX IF NOT EXISTS "RevokedToken_tokenHash_key" ON "RevokedToken"("tokenHash");
CREATE INDEX IF NOT EXISTS "RevokedToken_expiresAt_idx" ON "RevokedToken"("expiresAt");

CREATE TABLE IF NOT EXISTS "Topic" ("id" UUID NOT NULL DEFAULT gen_random_uuid(), "slug" TEXT NOT NULL, "name" TEXT NOT NULL, CONSTRAINT "Topic_pkey" PRIMARY KEY ("id"));
CREATE UNIQUE INDEX IF NOT EXISTS "Topic_slug_key" ON "Topic"("slug");
CREATE TABLE IF NOT EXISTS "Subtopic" ("id" UUID NOT NULL DEFAULT gen_random_uuid(), "topicId" UUID NOT NULL, "slug" TEXT NOT NULL, "name" TEXT NOT NULL, CONSTRAINT "Subtopic_pkey" PRIMARY KEY ("id"), CONSTRAINT "Subtopic_topicId_fkey" FOREIGN KEY ("topicId") REFERENCES "Topic"("id") ON DELETE RESTRICT);
CREATE UNIQUE INDEX IF NOT EXISTS "Subtopic_slug_key" ON "Subtopic"("slug");
CREATE UNIQUE INDEX IF NOT EXISTS "Subtopic_id_topicId_key" ON "Subtopic"("id","topicId");
CREATE TABLE IF NOT EXISTS "Pattern" ("id" UUID NOT NULL DEFAULT gen_random_uuid(), "topicId" UUID NOT NULL, "slug" TEXT NOT NULL, "name" TEXT NOT NULL, CONSTRAINT "Pattern_pkey" PRIMARY KEY ("id"), CONSTRAINT "Pattern_topicId_fkey" FOREIGN KEY ("topicId") REFERENCES "Topic"("id") ON DELETE RESTRICT);
CREATE UNIQUE INDEX IF NOT EXISTS "Pattern_slug_key" ON "Pattern"("slug");
CREATE UNIQUE INDEX IF NOT EXISTS "Pattern_id_topicId_key" ON "Pattern"("id","topicId");

CREATE TABLE IF NOT EXISTS "Question" (
 "id" UUID NOT NULL DEFAULT gen_random_uuid(), "slug" TEXT NOT NULL, "title" TEXT NOT NULL, "statement" TEXT NOT NULL, "constraints" TEXT NOT NULL,
 "difficulty" "Difficulty" NOT NULL, "rating" INTEGER NOT NULL, "rarity" "Rarity" NOT NULL DEFAULT 'COMMON', "adaptiveWeight" DOUBLE PRECISION NOT NULL DEFAULT 1,
 "status" "QuestionStatus" NOT NULL DEFAULT 'DRAFT', "topicId" UUID NOT NULL, "subtopicId" UUID NOT NULL, "patternId" UUID NOT NULL,
 "functionName" TEXT NOT NULL, "signature" JSONB NOT NULL, "starterCode" JSONB NOT NULL, "expectedTimeComplexity" TEXT NOT NULL, "expectedSpaceComplexity" TEXT NOT NULL,
 "acceptableApproaches" TEXT[] NOT NULL, "concepts" TEXT[] NOT NULL, "prerequisites" TEXT[] NOT NULL, "commonMistakes" TEXT[] NOT NULL, "edgeCaseConcepts" TEXT[] NOT NULL,
 "interviewerIntent" TEXT NOT NULL, "skillsEvaluated" TEXT[] NOT NULL, "failureModes" TEXT[] NOT NULL, "difficultyDimensions" JSONB NOT NULL,
 "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP, "updatedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
 "sourceUrl" TEXT, "subPattern" JSONB, "resources" JSONB, "referenceSolution" JSONB,
 CONSTRAINT "Question_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX IF NOT EXISTS "Question_slug_key" ON "Question"("slug");
CREATE INDEX IF NOT EXISTS "Question_status_rating_idx" ON "Question"("status","rating");
CREATE INDEX IF NOT EXISTS "Question_topicId_idx" ON "Question"("topicId");

CREATE TABLE IF NOT EXISTS "QuestionTestCase" (
 "id" UUID NOT NULL DEFAULT gen_random_uuid(), "questionId" UUID NOT NULL, "position" INTEGER NOT NULL, "category" "TestCategory" NOT NULL,
 "isHidden" BOOLEAN NOT NULL DEFAULT true, "args" JSONB NOT NULL, "expected" JSONB NOT NULL,
 CONSTRAINT "QuestionTestCase_pkey" PRIMARY KEY ("id"), CONSTRAINT "QuestionTestCase_questionId_fkey" FOREIGN KEY ("questionId") REFERENCES "Question"("id") ON DELETE CASCADE
);
CREATE UNIQUE INDEX IF NOT EXISTS "QuestionTestCase_questionId_position_key" ON "QuestionTestCase"("questionId","position");

CREATE TABLE IF NOT EXISTS "Interview" (
 "id" UUID NOT NULL DEFAULT gen_random_uuid(), "userId" UUID NOT NULL, "status" "InterviewStatus" NOT NULL DEFAULT 'CREATED',
 "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP, "startedAt" TIMESTAMP(3), "expiresAt" TIMESTAMP(3), "completedAt" TIMESTAMP(3),
 CONSTRAINT "Interview_pkey" PRIMARY KEY ("id"), CONSTRAINT "Interview_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id")
);
CREATE INDEX IF NOT EXISTS "Interview_userId_createdAt_idx" ON "Interview"("userId","createdAt");

CREATE TABLE IF NOT EXISTS "InterviewQuestion" (
 "id" UUID NOT NULL DEFAULT gen_random_uuid(), "interviewId" UUID NOT NULL, "questionId" UUID NOT NULL, "position" INTEGER NOT NULL,
 "status" "InterviewQuestionStatus" NOT NULL DEFAULT 'PENDING', "selectionReason" JSONB NOT NULL, "questionRatingAtSelection" INTEGER NOT NULL,
 "startedAt" TIMESTAMP(3), "finishedAt" TIMESTAMP(3),
 CONSTRAINT "InterviewQuestion_pkey" PRIMARY KEY ("id"),
 CONSTRAINT "InterviewQuestion_interviewId_fkey" FOREIGN KEY ("interviewId") REFERENCES "Interview"("id") ON DELETE RESTRICT,
 CONSTRAINT "InterviewQuestion_questionId_fkey" FOREIGN KEY ("questionId") REFERENCES "Question"("id") ON DELETE RESTRICT
);
CREATE UNIQUE INDEX IF NOT EXISTS "InterviewQuestion_interviewId_position_key" ON "InterviewQuestion"("interviewId","position");
CREATE UNIQUE INDEX IF NOT EXISTS "InterviewQuestion_interviewId_questionId_key" ON "InterviewQuestion"("interviewId","questionId");

CREATE TABLE IF NOT EXISTS "CodeSubmission" (
 "id" UUID NOT NULL DEFAULT gen_random_uuid(), "interviewQuestionId" UUID NOT NULL, "kind" "SubmissionKind" NOT NULL, "idempotencyKey" TEXT NOT NULL,
 "language" "Language" NOT NULL, "sourceCode" TEXT NOT NULL, "status" "SubmissionStatus" NOT NULL DEFAULT 'PENDING', "verdict" "Verdict",
 "passedTests" INTEGER, "totalTests" INTEGER, "runtimeMs" INTEGER, "memoryKb" INTEGER, "compileOutput" TEXT, "stderr" TEXT, "stdout" TEXT,
 "diagnostics" JSONB, "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP, "evaluatedAt" TIMESTAMP(3),
 CONSTRAINT "CodeSubmission_pkey" PRIMARY KEY ("id"), CONSTRAINT "CodeSubmission_interviewQuestionId_fkey" FOREIGN KEY ("interviewQuestionId") REFERENCES "InterviewQuestion"("id") ON DELETE RESTRICT
);
CREATE UNIQUE INDEX IF NOT EXISTS "CodeSubmission_interviewQuestionId_idempotencyKey_key" ON "CodeSubmission"("interviewQuestionId","idempotencyKey");

CREATE TABLE IF NOT EXISTS "UserTopicMastery" ("userId" UUID NOT NULL,"topicId" UUID NOT NULL,"attempts" INTEGER NOT NULL DEFAULT 0,"solved" INTEGER NOT NULL DEFAULT 0,"totalSubmissions" INTEGER NOT NULL DEFAULT 0,"totalTimeSeconds" INTEGER NOT NULL DEFAULT 0,"score" DOUBLE PRECISION NOT NULL DEFAULT 0,"updatedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,CONSTRAINT "UserTopicMastery_pkey" PRIMARY KEY ("userId","topicId"),CONSTRAINT "UserTopicMastery_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE,CONSTRAINT "UserTopicMastery_topicId_fkey" FOREIGN KEY ("topicId") REFERENCES "Topic"("id") ON DELETE RESTRICT);
CREATE TABLE IF NOT EXISTS "UserSubtopicMastery" ("userId" UUID NOT NULL,"subtopicId" UUID NOT NULL,"attempts" INTEGER NOT NULL DEFAULT 0,"solved" INTEGER NOT NULL DEFAULT 0,"totalSubmissions" INTEGER NOT NULL DEFAULT 0,"totalTimeSeconds" INTEGER NOT NULL DEFAULT 0,"score" DOUBLE PRECISION NOT NULL DEFAULT 0,"updatedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,CONSTRAINT "UserSubtopicMastery_pkey" PRIMARY KEY ("userId","subtopicId"),CONSTRAINT "UserSubtopicMastery_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE,CONSTRAINT "UserSubtopicMastery_subtopicId_fkey" FOREIGN KEY ("subtopicId") REFERENCES "Subtopic"("id") ON DELETE RESTRICT);
CREATE TABLE IF NOT EXISTS "UserPatternMastery" ("userId" UUID NOT NULL,"patternId" UUID NOT NULL,"attempts" INTEGER NOT NULL DEFAULT 0,"solved" INTEGER NOT NULL DEFAULT 0,"totalSubmissions" INTEGER NOT NULL DEFAULT 0,"totalTimeSeconds" INTEGER NOT NULL DEFAULT 0,"score" DOUBLE PRECISION NOT NULL DEFAULT 0,"updatedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,CONSTRAINT "UserPatternMastery_pkey" PRIMARY KEY ("userId","patternId"),CONSTRAINT "UserPatternMastery_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE,CONSTRAINT "UserPatternMastery_patternId_fkey" FOREIGN KEY ("patternId") REFERENCES "Pattern"("id") ON DELETE RESTRICT);

CREATE TABLE IF NOT EXISTS "UserRatingHistory" ("id" UUID NOT NULL DEFAULT gen_random_uuid(),"userId" UUID NOT NULL,"interviewQuestionId" UUID NOT NULL,"ratingBefore" INTEGER NOT NULL,"ratingAfter" INTEGER NOT NULL,"delta" INTEGER NOT NULL,"policyVersion" TEXT NOT NULL,"reasons" JSONB NOT NULL,"createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,CONSTRAINT "UserRatingHistory_pkey" PRIMARY KEY ("id"),CONSTRAINT "UserRatingHistory_interviewQuestionId_key" UNIQUE ("interviewQuestionId"),CONSTRAINT "UserRatingHistory_interviewQuestionId_fkey" FOREIGN KEY ("interviewQuestionId") REFERENCES "InterviewQuestion"("id") ON DELETE RESTRICT,CONSTRAINT "UserRatingHistory_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE RESTRICT);
CREATE INDEX IF NOT EXISTS "UserRatingHistory_userId_createdAt_idx" ON "UserRatingHistory"("userId","createdAt");

CREATE TABLE IF NOT EXISTS "Report" ("id" UUID NOT NULL DEFAULT gen_random_uuid(),"interviewId" UUID NOT NULL,"policyVersion" TEXT NOT NULL,"summary" JSONB NOT NULL,"createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,CONSTRAINT "Report_pkey" PRIMARY KEY ("id"),CONSTRAINT "Report_interviewId_key" UNIQUE ("interviewId"),CONSTRAINT "Report_interviewId_fkey" FOREIGN KEY ("interviewId") REFERENCES "Interview"("id") ON DELETE RESTRICT);

DO $$ BEGIN
  ALTER TABLE "Question" ADD CONSTRAINT "Question_topicId_fkey" FOREIGN KEY ("topicId") REFERENCES "Topic"("id") ON DELETE RESTRICT;
EXCEPTION WHEN duplicate_object THEN NULL;
END $$;
DO $$ BEGIN
  ALTER TABLE "Question" ADD CONSTRAINT "Question_subtopicId_topicId_fkey" FOREIGN KEY ("subtopicId","topicId") REFERENCES "Subtopic"("id","topicId") ON DELETE RESTRICT;
EXCEPTION WHEN duplicate_object THEN NULL;
END $$;
DO $$ BEGIN
  ALTER TABLE "Question" ADD CONSTRAINT "Question_patternId_topicId_fkey" FOREIGN KEY ("patternId","topicId") REFERENCES "Pattern"("id","topicId") ON DELETE RESTRICT;
EXCEPTION WHEN duplicate_object THEN NULL;
END $$;
