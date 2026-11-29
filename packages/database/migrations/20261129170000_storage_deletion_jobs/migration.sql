CREATE TABLE "storage_deletion_jobs" (
  "id" TEXT NOT NULL,
  "key" TEXT NOT NULL,
  "reason" TEXT NOT NULL,
  "attempts" INTEGER NOT NULL DEFAULT 0,
  "availableAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "lockedAt" TIMESTAMP(3),
  "lastError" TEXT,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "completedAt" TIMESTAMP(3),
  "requestedById" TEXT,
  CONSTRAINT "storage_deletion_jobs_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "storage_deletion_jobs_key_key" UNIQUE ("key"),
  CONSTRAINT "storage_deletion_jobs_requestedById_fkey" FOREIGN KEY ("requestedById") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE
);

CREATE INDEX "storage_deletion_jobs_completedAt_availableAt_lockedAt_idx"
ON "storage_deletion_jobs"("completedAt", "availableAt", "lockedAt");
