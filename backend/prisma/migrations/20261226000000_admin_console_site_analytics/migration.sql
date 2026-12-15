-- CreateTable
CREATE TABLE "AdminAuditLog" (
    "id" UUID NOT NULL,
    "actorId" UUID,
    "actorLabel" TEXT NOT NULL,
    "action" TEXT NOT NULL,
    "targetType" TEXT NOT NULL,
    "targetId" TEXT,
    "summary" TEXT NOT NULL,
    "before" JSONB,
    "after" JSONB,
    "reason" TEXT,
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "AdminAuditLog_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "AppSetting" (
    "key" TEXT NOT NULL,
    "value" JSONB NOT NULL,
    "updatedBy" UUID,
    "updatedAt" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "AppSetting_pkey" PRIMARY KEY ("key")
);

-- CreateTable
CREATE TABLE "AiCallLog" (
    "id" UUID NOT NULL,
    "feature" TEXT NOT NULL,
    "model" TEXT NOT NULL,
    "ok" BOOLEAN NOT NULL,
    "errorCode" TEXT,
    "durationMs" INTEGER NOT NULL,
    "inputTokens" INTEGER,
    "outputTokens" INTEGER,
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "AiCallLog_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ImportRun" (
    "id" UUID NOT NULL,
    "kind" TEXT NOT NULL,
    "startedBy" TEXT NOT NULL,
    "folderName" TEXT NOT NULL,
    "companies" INTEGER NOT NULL,
    "links" INTEGER NOT NULL,
    "ignoredRows" INTEGER NOT NULL,
    "startedAt" TIMESTAMPTZ(3) NOT NULL,
    "finishedAt" TIMESTAMPTZ(3),

    CONSTRAINT "ImportRun_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "Announcement" (
    "id" UUID NOT NULL,
    "title" TEXT NOT NULL,
    "body" TEXT NOT NULL,
    "audience" JSONB NOT NULL,
    "createdBy" UUID NOT NULL,
    "recipients" INTEGER NOT NULL,
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "Announcement_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ContestDisqualification" (
    "contestId" UUID NOT NULL,
    "userId" UUID NOT NULL,
    "reason" TEXT NOT NULL,
    "disqualifiedBy" UUID NOT NULL,
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "ContestDisqualification_pkey" PRIMARY KEY ("contestId","userId")
);

-- CreateTable
CREATE TABLE "SiteEvent" (
    "id" BIGSERIAL NOT NULL,
    "ts" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "visitorId" TEXT,
    "sessionId" TEXT,
    "userId" UUID,
    "type" TEXT NOT NULL,
    "route" TEXT,
    "app" TEXT,
    "name" TEXT,
    "referrerHost" TEXT,
    "country" VARCHAR(2),
    "device" TEXT,
    "browser" TEXT,
    "os" TEXT,
    "durationMs" INTEGER,
    "metric" TEXT,
    "value" DOUBLE PRECISION,
    "payload" JSONB,

    CONSTRAINT "SiteEvent_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "SiteDaily" (
    "day" DATE NOT NULL,
    "visitors" INTEGER NOT NULL,
    "newVisitors" INTEGER NOT NULL,
    "sessions" INTEGER NOT NULL,
    "views" INTEGER NOT NULL,
    "bounces" INTEGER NOT NULL,
    "totalDurationMs" BIGINT NOT NULL,

    CONSTRAINT "SiteDaily_pkey" PRIMARY KEY ("day")
);

-- CreateTable
CREATE TABLE "SitePageDaily" (
    "day" DATE NOT NULL,
    "route" TEXT NOT NULL,
    "views" INTEGER NOT NULL,
    "visitors" INTEGER NOT NULL,
    "sessions" INTEGER NOT NULL,
    "entries" INTEGER NOT NULL,
    "exits" INTEGER NOT NULL,
    "totalDurationMs" BIGINT NOT NULL,

    CONSTRAINT "SitePageDaily_pkey" PRIMARY KEY ("day","route")
);

-- CreateTable
CREATE TABLE "SiteAppDaily" (
    "day" DATE NOT NULL,
    "app" TEXT NOT NULL,
    "opens" INTEGER NOT NULL,
    "visitors" INTEGER NOT NULL,
    "totalDurationMs" BIGINT NOT NULL,

    CONSTRAINT "SiteAppDaily_pkey" PRIMARY KEY ("day","app")
);

-- CreateTable
CREATE TABLE "WebVitalDaily" (
    "day" DATE NOT NULL,
    "route" TEXT NOT NULL,
    "metric" TEXT NOT NULL,
    "samples" INTEGER NOT NULL,
    "buckets" INTEGER[],

    CONSTRAINT "WebVitalDaily_pkey" PRIMARY KEY ("day","route","metric")
);

-- CreateTable
CREATE TABLE "ApiMetricMinute" (
    "minute" TIMESTAMPTZ(3) NOT NULL,
    "method" TEXT NOT NULL,
    "route" TEXT NOT NULL,
    "count" INTEGER NOT NULL,
    "errors" INTEGER NOT NULL,
    "sumMs" DOUBLE PRECISION NOT NULL,
    "buckets" INTEGER[],

    CONSTRAINT "ApiMetricMinute_pkey" PRIMARY KEY ("minute","method","route")
);

-- CreateTable
CREATE TABLE "ApiMetricHourly" (
    "hour" TIMESTAMPTZ(3) NOT NULL,
    "method" TEXT NOT NULL,
    "route" TEXT NOT NULL,
    "count" INTEGER NOT NULL,
    "errors" INTEGER NOT NULL,
    "sumMs" DOUBLE PRECISION NOT NULL,
    "buckets" INTEGER[],

    CONSTRAINT "ApiMetricHourly_pkey" PRIMARY KEY ("hour","method","route")
);

-- CreateTable
CREATE TABLE "ClientErrorGroup" (
    "hash" TEXT NOT NULL,
    "message" TEXT NOT NULL,
    "route" TEXT,
    "firstSeen" TIMESTAMPTZ(3) NOT NULL,
    "lastSeen" TIMESTAMPTZ(3) NOT NULL,
    "count" INTEGER NOT NULL,
    "samples" JSONB NOT NULL,

    CONSTRAINT "ClientErrorGroup_pkey" PRIMARY KEY ("hash")
);

-- CreateIndex
CREATE INDEX "AdminAuditLog_createdAt_idx" ON "AdminAuditLog"("createdAt");

-- CreateIndex
CREATE INDEX "AdminAuditLog_targetType_targetId_idx" ON "AdminAuditLog"("targetType", "targetId");

-- CreateIndex
CREATE INDEX "AdminAuditLog_actorId_createdAt_idx" ON "AdminAuditLog"("actorId", "createdAt");

-- CreateIndex
CREATE INDEX "AiCallLog_createdAt_idx" ON "AiCallLog"("createdAt");

-- CreateIndex
CREATE INDEX "AiCallLog_feature_createdAt_idx" ON "AiCallLog"("feature", "createdAt");

-- CreateIndex
CREATE INDEX "ImportRun_kind_startedAt_idx" ON "ImportRun"("kind", "startedAt");

-- CreateIndex
CREATE INDEX "Announcement_createdAt_idx" ON "Announcement"("createdAt");

-- CreateIndex
CREATE INDEX "SiteEvent_ts_idx" ON "SiteEvent"("ts");

-- CreateIndex
CREATE INDEX "SiteEvent_type_ts_idx" ON "SiteEvent"("type", "ts");

-- CreateIndex
CREATE INDEX "SiteEvent_visitorId_ts_idx" ON "SiteEvent"("visitorId", "ts");

-- CreateIndex
CREATE INDEX "SiteEvent_sessionId_ts_idx" ON "SiteEvent"("sessionId", "ts");

-- CreateIndex
CREATE INDEX "ClientErrorGroup_lastSeen_idx" ON "ClientErrorGroup"("lastSeen");

-- AddForeignKey
ALTER TABLE "ContestDisqualification" ADD CONSTRAINT "ContestDisqualification_contestId_fkey" FOREIGN KEY ("contestId") REFERENCES "Contest"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ContestDisqualification" ADD CONSTRAINT "ContestDisqualification_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;
