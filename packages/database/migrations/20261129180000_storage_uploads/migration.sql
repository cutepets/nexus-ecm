CREATE TABLE "storage_uploads" (
  "id" TEXT NOT NULL,
  "key" TEXT NOT NULL,
  "expiresAt" TIMESTAMP(3) NOT NULL,
  "claimedAt" TIMESTAMP(3),
  "deletedAt" TIMESTAMP(3),
  "lockedAt" TIMESTAMP(3),
  "attempts" INTEGER NOT NULL DEFAULT 0,
  "lastError" TEXT,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "storage_uploads_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "storage_uploads_key_key" UNIQUE ("key")
);

CREATE INDEX "storage_uploads_claimedAt_deletedAt_expiresAt_lockedAt_idx"
ON "storage_uploads"("claimedAt", "deletedAt", "expiresAt", "lockedAt");
