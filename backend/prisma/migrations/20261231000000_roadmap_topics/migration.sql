-- CreateTable
CREATE TABLE "RoadmapTopic" (
    "id" UUID NOT NULL,
    "stageId" UUID NOT NULL,
    "parentId" UUID,
    "externalId" TEXT NOT NULL,
    "title" TEXT NOT NULL,
    "position" INTEGER NOT NULL,
    "videoTitle" TEXT,
    "videoCreator" TEXT,
    "videoLanguage" TEXT,
    "videoUrl" TEXT,
    "videoStatus" "RoadmapResourceStatus",

    CONSTRAINT "RoadmapTopic_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "RoadmapTopicCheck" (
    "userId" UUID NOT NULL,
    "topicId" UUID NOT NULL,
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "RoadmapTopicCheck_pkey" PRIMARY KEY ("userId","topicId")
);

-- CreateIndex
CREATE UNIQUE INDEX "RoadmapTopic_externalId_key" ON "RoadmapTopic"("externalId");

-- CreateIndex
CREATE INDEX "RoadmapTopic_stageId_position_idx" ON "RoadmapTopic"("stageId", "position");

-- AddForeignKey
ALTER TABLE "RoadmapTopic" ADD CONSTRAINT "RoadmapTopic_stageId_fkey" FOREIGN KEY ("stageId") REFERENCES "RoadmapStage"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "RoadmapTopic" ADD CONSTRAINT "RoadmapTopic_parentId_fkey" FOREIGN KEY ("parentId") REFERENCES "RoadmapTopic"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "RoadmapTopicCheck" ADD CONSTRAINT "RoadmapTopicCheck_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "RoadmapTopicCheck" ADD CONSTRAINT "RoadmapTopicCheck_topicId_fkey" FOREIGN KEY ("topicId") REFERENCES "RoadmapTopic"("id") ON DELETE CASCADE ON UPDATE CASCADE;

