-- AlterTable
ALTER TABLE "ImportRun" ADD COLUMN     "summary" JSONB;

-- CreateTable
CREATE TABLE "QuestionValidation" (
    "questionId" UUID NOT NULL,
    "ok" BOOLEAN NOT NULL,
    "testsHash" TEXT NOT NULL,
    "passed" INTEGER NOT NULL,
    "total" INTEGER NOT NULL,
    "results" JSONB NOT NULL,
    "validatedBy" UUID,
    "validatedAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "QuestionValidation_pkey" PRIMARY KEY ("questionId")
);

-- AddForeignKey
ALTER TABLE "QuestionValidation" ADD CONSTRAINT "QuestionValidation_questionId_fkey" FOREIGN KEY ("questionId") REFERENCES "Question"("id") ON DELETE CASCADE ON UPDATE CASCADE;
