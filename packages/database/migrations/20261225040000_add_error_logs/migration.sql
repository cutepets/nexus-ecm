-- CreateTable
CREATE TABLE "error_groups" (
    "id" TEXT NOT NULL,
    "fingerprint" TEXT NOT NULL,
    "source" TEXT NOT NULL,
    "level" TEXT NOT NULL,
    "errorCode" TEXT NOT NULL,
    "message" TEXT NOT NULL,
    "location" TEXT NOT NULL,
    "count" INTEGER NOT NULL DEFAULT 1,
    "userIds" TEXT[] DEFAULT ARRAY[]::TEXT[],
    "firstSeenAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "lastSeenAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "recurred" BOOLEAN NOT NULL DEFAULT false,
    "resolvedAt" TIMESTAMP(3),
    "resolvedById" TEXT,
    "resolvedByName" TEXT,
    "resolutionNote" TEXT,

    CONSTRAINT "error_groups_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "error_events" (
    "id" TEXT NOT NULL,
    "groupId" TEXT NOT NULL,
    "occurredAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "requestId" TEXT,
    "jobName" TEXT,
    "apiRelease" TEXT,
    "webRelease" TEXT,
    "userId" TEXT,
    "role" TEXT,
    "branchId" TEXT,
    "branchName" TEXT,
    "device" TEXT,
    "screen" TEXT,
    "action" TEXT,
    "steps" TEXT[] DEFAULT ARRAY[]::TEXT[],
    "method" TEXT,
    "path" TEXT,
    "httpStatus" INTEGER,
    "durationMs" INTEGER,
    "errorName" TEXT,
    "message" TEXT NOT NULL,
    "stack" TEXT,
    "input" TEXT,

    CONSTRAINT "error_events_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "error_groups_fingerprint_key" ON "error_groups"("fingerprint");

-- CreateIndex
CREATE INDEX "error_groups_lastSeenAt_idx" ON "error_groups"("lastSeenAt");

-- CreateIndex
CREATE INDEX "error_events_groupId_occurredAt_idx" ON "error_events"("groupId", "occurredAt");

-- CreateIndex
CREATE INDEX "error_events_requestId_idx" ON "error_events"("requestId");

-- AddForeignKey
ALTER TABLE "error_events" ADD CONSTRAINT "error_events_groupId_fkey" FOREIGN KEY ("groupId") REFERENCES "error_groups"("id") ON DELETE CASCADE ON UPDATE CASCADE;

