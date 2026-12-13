-- CreateEnum
CREATE TYPE "DevicePushPlatform" AS ENUM ('ANDROID_FCM', 'IOS_APNS');

-- CreateTable
CREATE TABLE "device_push_tokens" (
    "id" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "employeeId" TEXT,
    "platform" "DevicePushPlatform" NOT NULL DEFAULT 'ANDROID_FCM',
    "token" TEXT NOT NULL,
    "appId" VARCHAR(64) NOT NULL DEFAULT 'nexus-ecm',
    "appVersion" VARCHAR(32),
    "deviceModel" VARCHAR(120),
    "manufacturer" VARCHAR(80),
    "osVersion" VARCHAR(40),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "lastSeenAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "disabledAt" TIMESTAMP(3),

    CONSTRAINT "device_push_tokens_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "device_push_tokens_token_key" ON "device_push_tokens"("token");

-- CreateIndex
CREATE INDEX "device_push_tokens_userId_disabledAt_idx" ON "device_push_tokens"("userId", "disabledAt");

-- CreateIndex
CREATE INDEX "device_push_tokens_employeeId_disabledAt_idx" ON "device_push_tokens"("employeeId", "disabledAt");

-- AddForeignKey
ALTER TABLE "device_push_tokens" ADD CONSTRAINT "device_push_tokens_userId_fkey" FOREIGN KEY ("userId") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;
