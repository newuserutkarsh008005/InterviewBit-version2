-- CreateEnum
CREATE TYPE "CompanyRecency" AS ENUM ('LAST_30_DAYS', 'LAST_3_MONTHS', 'LAST_6_MONTHS', 'OLDER');

-- CreateTable
CREATE TABLE "Company" (
    "id" UUID NOT NULL,
    "slug" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "Company_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "QuestionCompany" (
    "companyId" UUID NOT NULL,
    "questionId" UUID NOT NULL,
    "frequency" DOUBLE PRECISION,
    "recency" "CompanyRecency" NOT NULL,

    CONSTRAINT "QuestionCompany_pkey" PRIMARY KEY ("companyId","questionId")
);

-- CreateIndex
CREATE UNIQUE INDEX "Company_slug_key" ON "Company"("slug");

-- CreateIndex
CREATE INDEX "QuestionCompany_questionId_idx" ON "QuestionCompany"("questionId");

-- AddForeignKey
ALTER TABLE "QuestionCompany" ADD CONSTRAINT "QuestionCompany_companyId_fkey" FOREIGN KEY ("companyId") REFERENCES "Company"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "QuestionCompany" ADD CONSTRAINT "QuestionCompany_questionId_fkey" FOREIGN KEY ("questionId") REFERENCES "Question"("id") ON DELETE CASCADE ON UPDATE CASCADE;
