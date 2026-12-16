-- A contest rating row has no interview question and no question slug; its sourceKey is the contest id, so a contest is rated once per person.
ALTER TABLE "UserRatingHistory" DROP CONSTRAINT "UserRatingHistory_source_consistent";
ALTER TABLE "UserRatingHistory" ADD CONSTRAINT "UserRatingHistory_source_consistent" CHECK (
  ("sourceType" = 'INTERVIEW_QUESTION' AND "interviewQuestionId" IS NOT NULL)
  OR ("sourceType" = 'PRACTICE_QUESTION' AND "interviewQuestionId" IS NULL AND "questionSlug" IS NOT NULL AND "sourceKey" IS NOT NULL)
  OR ("sourceType" = 'CONTEST' AND "interviewQuestionId" IS NULL AND "sourceKey" IS NOT NULL)
);
