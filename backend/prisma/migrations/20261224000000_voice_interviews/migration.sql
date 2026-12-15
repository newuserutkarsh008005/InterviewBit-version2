-- CreateEnum
CREATE TYPE "VoiceStatus" AS ENUM ('ACTIVE', 'FINISHED', 'ABANDONED');

-- CreateEnum
CREATE TYPE "VoiceStage" AS ENUM ('INTRO', 'RESUME', 'ROLE', 'CODING', 'WRAPUP');

-- CreateEnum
CREATE TYPE "VoiceSpeaker" AS ENUM ('AI', 'CANDIDATE');

-- CreateTable
CREATE TABLE "VoiceInterview" (
    "id" UUID NOT NULL,
    "userId" UUID NOT NULL,
    "status" "VoiceStatus" NOT NULL DEFAULT 'ACTIVE',
    "stage" "VoiceStage" NOT NULL DEFAULT 'INTRO',
    "targetRole" TEXT NOT NULL,
    "level" TEXT NOT NULL,
    "jobDescription" TEXT,
    "resumeText" TEXT,
    "consentAt" TIMESTAMPTZ(3) NOT NULL,
    "consentVersion" TEXT NOT NULL,
    "questionSlug" TEXT,
    "language" TEXT,
    "code" TEXT,
    "codeUpdatedAt" TIMESTAMPTZ(3),
    "lastNudgeAt" TIMESTAMPTZ(3),
    "aiCalls" INTEGER NOT NULL DEFAULT 0,
    "notes" JSONB NOT NULL DEFAULT '[]',
    "report" JSONB,
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMPTZ(3) NOT NULL,
    "finishedAt" TIMESTAMPTZ(3),

    CONSTRAINT "VoiceInterview_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "VoiceTurn" (
    "id" UUID NOT NULL,
    "interviewId" UUID NOT NULL,
    "position" INTEGER NOT NULL,
    "speaker" "VoiceSpeaker" NOT NULL,
    "stage" "VoiceStage" NOT NULL,
    "text" TEXT NOT NULL,
    "clientTurnId" TEXT,
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "VoiceTurn_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "VoiceInterview_userId_status_idx" ON "VoiceInterview"("userId", "status");

-- CreateIndex
CREATE INDEX "VoiceInterview_userId_createdAt_idx" ON "VoiceInterview"("userId", "createdAt");

-- CreateIndex
CREATE UNIQUE INDEX "VoiceTurn_interviewId_position_key" ON "VoiceTurn"("interviewId", "position");

-- CreateIndex
CREATE UNIQUE INDEX "VoiceTurn_interviewId_clientTurnId_key" ON "VoiceTurn"("interviewId", "clientTurnId");

-- AddForeignKey
ALTER TABLE "VoiceInterview" ADD CONSTRAINT "VoiceInterview_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "VoiceTurn" ADD CONSTRAINT "VoiceTurn_interviewId_fkey" FOREIGN KEY ("interviewId") REFERENCES "VoiceInterview"("id") ON DELETE CASCADE ON UPDATE CASCADE;
