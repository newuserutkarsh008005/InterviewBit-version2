-- CreateEnum
CREATE TYPE "PythonOppeKind" AS ENUM ('FUNCTION', 'PROGRAM');

-- CreateTable
CREATE TABLE "PythonOppeQuestion" (
    "id" UUID NOT NULL,
    "slug" TEXT NOT NULL,
    "exam" TEXT NOT NULL,
    "section" INTEGER NOT NULL,
    "problem" INTEGER NOT NULL,
    "title" TEXT NOT NULL,
    "kind" "PythonOppeKind" NOT NULL,
    "functionName" TEXT,
    "statement" TEXT NOT NULL,
    "starterCode" TEXT NOT NULL,
    "examples" JSONB NOT NULL,
    "testCases" JSONB NOT NULL,
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "PythonOppeQuestion_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "PythonOppeQuestion_slug_key" ON "PythonOppeQuestion"("slug");

-- CreateIndex
CREATE UNIQUE INDEX "PythonOppeQuestion_exam_section_problem_key" ON "PythonOppeQuestion"("exam", "section", "problem");
