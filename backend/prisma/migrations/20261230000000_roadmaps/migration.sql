-- CreateEnum
CREATE TYPE "RoadmapTaskKind" AS ENUM ('MINI', 'MAJOR', 'CAPSTONE');

-- CreateEnum
CREATE TYPE "RoadmapResourceKind" AS ENUM ('VIDEO', 'NOTES');

-- CreateEnum
CREATE TYPE "RoadmapResourceStatus" AS ENUM ('UNVERIFIED', 'FOUND', 'OFFICIAL', 'VERIFIED');

-- CreateEnum
CREATE TYPE "RoadmapStageStatus" AS ENUM ('OPEN', 'PASSED', 'SKIPPED');

-- CreateEnum
CREATE TYPE "RoadmapTestKind" AS ENUM ('STAGE', 'JUMP');

-- CreateEnum
CREATE TYPE "RoadmapTestStatus" AS ENUM ('ACTIVE', 'DONE');

-- CreateTable
CREATE TABLE "Roadmap" (
    "id" UUID NOT NULL,
    "slug" TEXT NOT NULL,
    "title" TEXT NOT NULL,
    "summary" TEXT NOT NULL DEFAULT '',
    "enabled" BOOLEAN NOT NULL DEFAULT true,
    "position" INTEGER NOT NULL DEFAULT 0,
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "Roadmap_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "RoadmapSection" (
    "id" UUID NOT NULL,
    "roadmapId" UUID NOT NULL,
    "slug" TEXT NOT NULL,
    "title" TEXT NOT NULL,
    "objective" TEXT NOT NULL DEFAULT '',
    "milestone" TEXT NOT NULL DEFAULT '',
    "weeks" TEXT NOT NULL DEFAULT '',
    "position" INTEGER NOT NULL,

    CONSTRAINT "RoadmapSection_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "RoadmapStage" (
    "id" UUID NOT NULL,
    "roadmapId" UUID NOT NULL,
    "sectionId" UUID NOT NULL,
    "slug" TEXT NOT NULL,
    "title" TEXT NOT NULL,
    "topics" TEXT[],
    "position" INTEGER NOT NULL,

    CONSTRAINT "RoadmapStage_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "RoadmapTask" (
    "id" UUID NOT NULL,
    "stageId" UUID NOT NULL,
    "externalId" TEXT NOT NULL,
    "kind" "RoadmapTaskKind" NOT NULL,
    "title" TEXT NOT NULL,
    "brief" TEXT NOT NULL,
    "rubric" JSONB NOT NULL,
    "position" INTEGER NOT NULL,

    CONSTRAINT "RoadmapTask_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "RoadmapResource" (
    "id" UUID NOT NULL,
    "stageId" UUID NOT NULL,
    "kind" "RoadmapResourceKind" NOT NULL,
    "creator" TEXT NOT NULL,
    "language" TEXT NOT NULL,
    "topic" TEXT NOT NULL,
    "url" TEXT,
    "status" "RoadmapResourceStatus" NOT NULL DEFAULT 'UNVERIFIED',
    "position" INTEGER NOT NULL,

    CONSTRAINT "RoadmapResource_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "RoadmapQuestion" (
    "id" UUID NOT NULL,
    "stageId" UUID NOT NULL,
    "externalId" TEXT NOT NULL,
    "prompt" TEXT NOT NULL,
    "options" TEXT[],
    "answer" INTEGER NOT NULL,
    "explanation" TEXT NOT NULL DEFAULT '',

    CONSTRAINT "RoadmapQuestion_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "RoadmapEnrollment" (
    "userId" UUID NOT NULL,
    "roadmapId" UUID NOT NULL,
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "RoadmapEnrollment_pkey" PRIMARY KEY ("userId","roadmapId")
);

-- CreateTable
CREATE TABLE "RoadmapProgress" (
    "userId" UUID NOT NULL,
    "stageId" UUID NOT NULL,
    "status" "RoadmapStageStatus" NOT NULL,
    "updatedAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "RoadmapProgress_pkey" PRIMARY KEY ("userId","stageId")
);

-- CreateTable
CREATE TABLE "RoadmapTest" (
    "id" UUID NOT NULL,
    "userId" UUID NOT NULL,
    "stageId" UUID NOT NULL,
    "kind" "RoadmapTestKind" NOT NULL,
    "status" "RoadmapTestStatus" NOT NULL DEFAULT 'ACTIVE',
    "snapshot" JSONB NOT NULL,
    "answers" JSONB,
    "percent" INTEGER,
    "passed" BOOLEAN,
    "startedAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "finishedAt" TIMESTAMPTZ(3),

    CONSTRAINT "RoadmapTest_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "Roadmap_slug_key" ON "Roadmap"("slug");

-- CreateIndex
CREATE UNIQUE INDEX "RoadmapSection_roadmapId_slug_key" ON "RoadmapSection"("roadmapId", "slug");

-- CreateIndex
CREATE UNIQUE INDEX "RoadmapSection_roadmapId_position_key" ON "RoadmapSection"("roadmapId", "position");

-- CreateIndex
CREATE INDEX "RoadmapStage_sectionId_idx" ON "RoadmapStage"("sectionId");

-- CreateIndex
CREATE UNIQUE INDEX "RoadmapStage_roadmapId_slug_key" ON "RoadmapStage"("roadmapId", "slug");

-- CreateIndex
CREATE UNIQUE INDEX "RoadmapStage_roadmapId_position_key" ON "RoadmapStage"("roadmapId", "position");

-- CreateIndex
CREATE UNIQUE INDEX "RoadmapTask_externalId_key" ON "RoadmapTask"("externalId");

-- CreateIndex
CREATE INDEX "RoadmapTask_stageId_position_idx" ON "RoadmapTask"("stageId", "position");

-- CreateIndex
CREATE INDEX "RoadmapResource_stageId_position_idx" ON "RoadmapResource"("stageId", "position");

-- CreateIndex
CREATE UNIQUE INDEX "RoadmapQuestion_externalId_key" ON "RoadmapQuestion"("externalId");

-- CreateIndex
CREATE INDEX "RoadmapQuestion_stageId_idx" ON "RoadmapQuestion"("stageId");

-- CreateIndex
CREATE INDEX "RoadmapTest_userId_stageId_status_idx" ON "RoadmapTest"("userId", "stageId", "status");

-- AddForeignKey
ALTER TABLE "RoadmapSection" ADD CONSTRAINT "RoadmapSection_roadmapId_fkey" FOREIGN KEY ("roadmapId") REFERENCES "Roadmap"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "RoadmapStage" ADD CONSTRAINT "RoadmapStage_roadmapId_fkey" FOREIGN KEY ("roadmapId") REFERENCES "Roadmap"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "RoadmapStage" ADD CONSTRAINT "RoadmapStage_sectionId_fkey" FOREIGN KEY ("sectionId") REFERENCES "RoadmapSection"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "RoadmapTask" ADD CONSTRAINT "RoadmapTask_stageId_fkey" FOREIGN KEY ("stageId") REFERENCES "RoadmapStage"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "RoadmapResource" ADD CONSTRAINT "RoadmapResource_stageId_fkey" FOREIGN KEY ("stageId") REFERENCES "RoadmapStage"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "RoadmapQuestion" ADD CONSTRAINT "RoadmapQuestion_stageId_fkey" FOREIGN KEY ("stageId") REFERENCES "RoadmapStage"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "RoadmapEnrollment" ADD CONSTRAINT "RoadmapEnrollment_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "RoadmapEnrollment" ADD CONSTRAINT "RoadmapEnrollment_roadmapId_fkey" FOREIGN KEY ("roadmapId") REFERENCES "Roadmap"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "RoadmapProgress" ADD CONSTRAINT "RoadmapProgress_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "RoadmapProgress" ADD CONSTRAINT "RoadmapProgress_stageId_fkey" FOREIGN KEY ("stageId") REFERENCES "RoadmapStage"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "RoadmapTest" ADD CONSTRAINT "RoadmapTest_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;
