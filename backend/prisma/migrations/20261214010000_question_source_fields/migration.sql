ALTER TABLE "Question"
  ADD COLUMN "sourceUrl" TEXT,
  ADD COLUMN "subPattern" JSONB,
  ADD COLUMN "resources" JSONB,
  ADD COLUMN "referenceSolution" JSONB;
