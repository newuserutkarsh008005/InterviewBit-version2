-- Behavioural events reported by the client during a Stress interview (Phase 3).
-- Additive: one new enum and one new table; nothing existing is altered. The Focus Score is computed on read and is not stored.
CREATE TYPE "BehaviourEventType" AS ENUM ('TAB_HIDDEN', 'TAB_VISIBLE', 'WINDOW_BLUR', 'WINDOW_FOCUS', 'FULLSCREEN_EXIT', 'FULLSCREEN_ENTER', 'CLIENT_RECONNECTED', 'TECHNICAL_INTERRUPTION');

CREATE TABLE "BehaviourEvent" (
    "id" UUID NOT NULL,
    "interviewId" UUID NOT NULL,
    "userId" UUID NOT NULL,
    "eventType" "BehaviourEventType" NOT NULL,
    "sequenceNumber" INTEGER NOT NULL,
    "occurredAt" TIMESTAMPTZ(3) NOT NULL,
    "receivedAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "durationMs" INTEGER,
    "metadata" JSONB,
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "BehaviourEvent_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "BehaviourEvent_interviewId_sequenceNumber_key" ON "BehaviourEvent"("interviewId", "sequenceNumber");
CREATE INDEX "BehaviourEvent_interviewId_occurredAt_idx" ON "BehaviourEvent"("interviewId", "occurredAt");

ALTER TABLE "BehaviourEvent" ADD CONSTRAINT "BehaviourEvent_interviewId_fkey" FOREIGN KEY ("interviewId") REFERENCES "Interview"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "BehaviourEvent" ADD CONSTRAINT "BehaviourEvent_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
