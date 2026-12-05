-- Settings Phase 3 — Stage 1/6: Session policy & Password policy (100% Additive)
-- Safe defaults preserve current behavior until explicitly configured:
--   accessTokenTtlMinutes = 15, refreshTokenTtlDays = 7,
--   idleTimeoutMinutes = 0 (off), maxConcurrentSessions = 0 (unlimited),
--   passwordMinLength = 8, complexity flags = false, passwordMaxAgeDays = 0,
--   forceChangeOnFirstLogin = false, forceChangeOnAdminReset = false.

-- 1. Additive nullable columns on users & refresh_tokens
ALTER TABLE "users"
  ADD COLUMN IF NOT EXISTS "passwordChangedAt" TIMESTAMP(3);

-- Backfill existing accounts to NOW() so no existing account is ever treated as expired.
-- Never touch existing users.mustChangePassword values.
UPDATE "users"
SET "passwordChangedAt" = NOW()
WHERE "passwordChangedAt" IS NULL;

ALTER TABLE "refresh_tokens"
  ADD COLUMN IF NOT EXISTS "lastActivityAt" TIMESTAMP(3);

UPDATE "refresh_tokens"
SET "lastActivityAt" = "createdAt"
WHERE "lastActivityAt" IS NULL;

CREATE INDEX IF NOT EXISTS "refresh_tokens_userId_revokedAt_expiresAt_idx"
  ON "refresh_tokens"("userId", "revokedAt", "expiresAt");

-- 2. Singleton security_policy_settings table
CREATE TABLE IF NOT EXISTS "security_policy_settings" (
  "id" TEXT NOT NULL DEFAULT 'default',
  "accessTokenTtlMinutes" INTEGER NOT NULL DEFAULT 15,
  "refreshTokenTtlDays" INTEGER NOT NULL DEFAULT 7,
  "idleTimeoutMinutes" INTEGER NOT NULL DEFAULT 0,
  "maxConcurrentSessions" INTEGER NOT NULL DEFAULT 0,
  "passwordMinLength" INTEGER NOT NULL DEFAULT 8,
  "passwordRequireUppercase" BOOLEAN NOT NULL DEFAULT false,
  "passwordRequireLowercase" BOOLEAN NOT NULL DEFAULT false,
  "passwordRequireNumbers" BOOLEAN NOT NULL DEFAULT false,
  "passwordRequireSpecial" BOOLEAN NOT NULL DEFAULT false,
  "passwordMaxAgeDays" INTEGER NOT NULL DEFAULT 0,
  "forceChangeOnFirstLogin" BOOLEAN NOT NULL DEFAULT false,
  "forceChangeOnAdminReset" BOOLEAN NOT NULL DEFAULT false,
  "updatedById" TEXT,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

  CONSTRAINT "security_policy_settings_pkey" PRIMARY KEY ("id")
);

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1
    FROM pg_constraint
    WHERE conname = 'security_policy_settings_updatedById_fkey'
  ) THEN
    ALTER TABLE "security_policy_settings"
      ADD CONSTRAINT "security_policy_settings_updatedById_fkey"
      FOREIGN KEY ("updatedById") REFERENCES "users"("id")
      ON DELETE SET NULL ON UPDATE CASCADE;
  END IF;
END $$;

-- 3. Idempotent default singleton row (never overwrites existing configuration)
INSERT INTO "security_policy_settings" ("id", "updatedAt")
VALUES ('default', CURRENT_TIMESTAMP)
ON CONFLICT ("id") DO NOTHING;
