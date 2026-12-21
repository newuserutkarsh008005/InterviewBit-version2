CREATE TABLE "PythonOppeScore" (
  "testId" TEXT NOT NULL,
  "userId" UUID NOT NULL,
  "questionSlug" TEXT NOT NULL,
  "points" INTEGER NOT NULL,
  "passedTests" INTEGER NOT NULL,
  "totalTests" INTEGER NOT NULL,
  "updatedAt" TIMESTAMPTZ(3) NOT NULL,
  CONSTRAINT "PythonOppeScore_pkey" PRIMARY KEY ("testId", "userId", "questionSlug")
);

CREATE INDEX "PythonOppeScore_testId_points_idx" ON "PythonOppeScore"("testId", "points");

ALTER TABLE "PythonOppeScore" ADD CONSTRAINT "PythonOppeScore_userId_fkey"
  FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;
