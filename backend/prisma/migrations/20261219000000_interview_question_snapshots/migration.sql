-- Latest editor contents per interview question (last write wins), used to submit the candidate's code at timeout.
-- Additive: one new table, nothing existing is altered.
CREATE TABLE "InterviewQuestionSnapshot" (
    "interviewQuestionId" UUID NOT NULL,
    "language" "Language" NOT NULL,
    "sourceCode" TEXT NOT NULL,
    "revision" INTEGER NOT NULL DEFAULT 1,
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "InterviewQuestionSnapshot_pkey" PRIMARY KEY ("interviewQuestionId")
);

ALTER TABLE "InterviewQuestionSnapshot" ADD CONSTRAINT "InterviewQuestionSnapshot_interviewQuestionId_fkey" FOREIGN KEY ("interviewQuestionId") REFERENCES "InterviewQuestion"("id") ON DELETE CASCADE ON UPDATE CASCADE;
