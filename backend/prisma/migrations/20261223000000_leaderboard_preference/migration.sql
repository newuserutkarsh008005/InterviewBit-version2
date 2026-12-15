-- Opt-in leaderboard visibility and chosen leaderboard name (Phase 6). Additive: one new table; nothing existing is altered.
CREATE TABLE "LeaderboardPreference" (
    "userId" UUID NOT NULL,
    "visible" BOOLEAN NOT NULL DEFAULT false,
    "leaderboardName" TEXT,
    "leaderboardNameKey" TEXT,
    "updatedAt" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "LeaderboardPreference_pkey" PRIMARY KEY ("userId")
);

CREATE UNIQUE INDEX "LeaderboardPreference_leaderboardNameKey_key" ON "LeaderboardPreference"("leaderboardNameKey");

ALTER TABLE "LeaderboardPreference" ADD CONSTRAINT "LeaderboardPreference_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;
