-- Rating history can now come from a practice question as well as an interview question.
-- Additive and backward compatible: no column is dropped, no row is rewritten, no rating is reset.
--   * "interviewQuestionId" becomes optional (practice rows have none); its unique index and foreign key (RESTRICT) are unchanged.
--   * Existing rows take sourceType 'INTERVIEW_QUESTION' from the column default and keep a null sourceKey.
--   * New rows carry sourceKey, the idempotency key within (user, sourceType), so a question cannot be rated twice.
-- Numbered after 20261217000000_add_platform_features so ordering is deterministic.

-- CreateEnum
CREATE TYPE "RatingSource" AS ENUM ('INTERVIEW_QUESTION', 'PRACTICE_QUESTION');

-- AlterTable
ALTER TABLE "UserRatingHistory"
  ADD COLUMN "performanceScore" DOUBLE PRECISION,
  ADD COLUMN "questionSlug" TEXT,
  ADD COLUMN "sourceKey" TEXT,
  ADD COLUMN "sourceType" "RatingSource" NOT NULL DEFAULT 'INTERVIEW_QUESTION',
  ALTER COLUMN "interviewQuestionId" DROP NOT NULL;

-- CreateIndex
CREATE UNIQUE INDEX "UserRatingHistory_userId_sourceType_sourceKey_key" ON "UserRatingHistory"("userId", "sourceType", "sourceKey");

-- A row names exactly one kind of source.
ALTER TABLE "UserRatingHistory" ADD CONSTRAINT "UserRatingHistory_source_consistent" CHECK (
  ("sourceType" = 'INTERVIEW_QUESTION' AND "interviewQuestionId" IS NOT NULL)
  OR ("sourceType" = 'PRACTICE_QUESTION' AND "interviewQuestionId" IS NULL AND "questionSlug" IS NOT NULL AND "sourceKey" IS NOT NULL)
);
