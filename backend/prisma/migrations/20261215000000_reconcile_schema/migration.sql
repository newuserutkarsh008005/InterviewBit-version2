-- Additive only. Closes gaps between the two ways a database reached this point:
-- fresh (all migrations run) or existing (20261214000000_init marked as applied).

-- Fresh databases: init creates "User" without this column.
ALTER TABLE "User" ADD COLUMN IF NOT EXISTS "avatarUrl" TEXT;

-- Existing databases: these checks were only defined in init.
-- "Interview_one_open_per_user" is left out on purpose: existing rows may hold several
-- open interviews per user, and creating it would fail. Add it after they are resolved.

DO $$ BEGIN
  ALTER TABLE "User" ADD CONSTRAINT "User_rating_positive" CHECK ("rating" > 0);
EXCEPTION WHEN duplicate_object THEN NULL;
END $$;
DO $$ BEGIN
  ALTER TABLE "Question" ADD CONSTRAINT "Question_rating_positive" CHECK ("rating" > 0);
EXCEPTION WHEN duplicate_object THEN NULL;
END $$;
DO $$ BEGIN
  ALTER TABLE "CodeSubmission" ADD CONSTRAINT "CodeSubmission_test_counts"
    CHECK ("passedTests" >= 0 AND "totalTests" >= 0 AND "passedTests" <= "totalTests");
EXCEPTION WHEN duplicate_object THEN NULL;
END $$;
DO $$ BEGIN
  ALTER TABLE "UserRatingHistory" ADD CONSTRAINT "UserRatingHistory_delta_consistent"
    CHECK ("ratingAfter" = "ratingBefore" + "delta" AND "ratingAfter" > 0);
EXCEPTION WHEN duplicate_object THEN NULL;
END $$;

CREATE INDEX IF NOT EXISTS "Subtopic_topicId_idx" ON "Subtopic" ("topicId");
CREATE INDEX IF NOT EXISTS "Pattern_topicId_idx" ON "Pattern" ("topicId");
