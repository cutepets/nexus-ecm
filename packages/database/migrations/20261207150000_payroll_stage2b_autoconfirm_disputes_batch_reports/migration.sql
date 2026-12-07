-- Payroll Stage 2b (Item 216):
-- 1. Auto-confirm & reminder configuration columns on payroll_settings
-- 2. Auto-confirm deadline, reminder tracking & disputeStatus columns on payslips
-- 3. Extended PayslipHistoryAction enum (AUTO_CONFIRMED, CONFIRM_REMINDED, DISPUTE_*)
-- 4. Multi-turn payslip_disputes and payslip_dispute_messages tables

-- CreateEnum
CREATE TYPE "PayslipDisputeStatus" AS ENUM ('OPEN', 'IN_PROGRESS', 'RESOLVED', 'CLOSED');

-- CreateEnum
CREATE TYPE "PayslipDisputeSenderRole" AS ENUM ('EMPLOYEE', 'MANAGER');

-- AlterEnum
ALTER TYPE "PayslipHistoryAction" ADD VALUE IF NOT EXISTS 'AUTO_CONFIRMED';
ALTER TYPE "PayslipHistoryAction" ADD VALUE IF NOT EXISTS 'CONFIRM_REMINDED';
ALTER TYPE "PayslipHistoryAction" ADD VALUE IF NOT EXISTS 'DISPUTE_OPENED';
ALTER TYPE "PayslipHistoryAction" ADD VALUE IF NOT EXISTS 'DISPUTE_REPLIED';
ALTER TYPE "PayslipHistoryAction" ADD VALUE IF NOT EXISTS 'DISPUTE_STATUS_CHANGED';

-- AlterTable: payroll_settings
ALTER TABLE "payroll_settings"
  ADD COLUMN IF NOT EXISTS "autoConfirmEnabled" BOOLEAN NOT NULL DEFAULT true,
  ADD COLUMN IF NOT EXISTS "autoConfirmDays" INTEGER NOT NULL DEFAULT 3,
  ADD COLUMN IF NOT EXISTS "confirmRemindAfterDays" INTEGER NOT NULL DEFAULT 1,
  ADD COLUMN IF NOT EXISTS "confirmRemindIntervalHours" INTEGER NOT NULL DEFAULT 24;

-- AlterTable: payslips
ALTER TABLE "payslips"
  ADD COLUMN IF NOT EXISTS "autoConfirmDueAt" TIMESTAMP(3),
  ADD COLUMN IF NOT EXISTS "autoConfirmed" BOOLEAN NOT NULL DEFAULT false,
  ADD COLUMN IF NOT EXISTS "lastConfirmReminderAt" TIMESTAMP(3),
  ADD COLUMN IF NOT EXISTS "confirmReminderCount" INTEGER NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS "disputeStatus" "PayslipDisputeStatus";

-- CreateTable: payslip_disputes
CREATE TABLE IF NOT EXISTS "payslip_disputes" (
    "id" TEXT NOT NULL,
    "payslipId" TEXT NOT NULL,
    "employeeId" TEXT NOT NULL,
    "status" "PayslipDisputeStatus" NOT NULL DEFAULT 'OPEN',
    "subject" VARCHAR(200),
    "revertedToDraft" BOOLEAN NOT NULL DEFAULT false,
    "openedById" TEXT,
    "resolvedById" TEXT,
    "resolvedAt" TIMESTAMP(3),
    "resolutionNote" TEXT,
    "closedById" TEXT,
    "closedAt" TIMESTAMP(3),
    "lastMessageAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "payslip_disputes_pkey" PRIMARY KEY ("id")
);

-- CreateTable: payslip_dispute_messages
CREATE TABLE IF NOT EXISTS "payslip_dispute_messages" (
    "id" TEXT NOT NULL,
    "disputeId" TEXT NOT NULL,
    "senderId" TEXT,
    "senderRole" "PayslipDisputeSenderRole" NOT NULL,
    "content" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "payslip_dispute_messages_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX IF NOT EXISTS "payslips_status_autoConfirmDueAt_idx" ON "payslips"("status", "autoConfirmDueAt");
CREATE INDEX IF NOT EXISTS "payslip_disputes_payslipId_createdAt_idx" ON "payslip_disputes"("payslipId", "createdAt");
CREATE INDEX IF NOT EXISTS "payslip_disputes_employeeId_status_idx" ON "payslip_disputes"("employeeId", "status");
CREATE INDEX IF NOT EXISTS "payslip_disputes_status_lastMessageAt_idx" ON "payslip_disputes"("status", "lastMessageAt");
CREATE INDEX IF NOT EXISTS "payslip_dispute_messages_disputeId_createdAt_idx" ON "payslip_dispute_messages"("disputeId", "createdAt");

-- AddForeignKey
ALTER TABLE "payslip_disputes" ADD CONSTRAINT "payslip_disputes_payslipId_fkey" FOREIGN KEY ("payslipId") REFERENCES "payslips"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "payslip_disputes" ADD CONSTRAINT "payslip_disputes_employeeId_fkey" FOREIGN KEY ("employeeId") REFERENCES "employees"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "payslip_disputes" ADD CONSTRAINT "payslip_disputes_openedById_fkey" FOREIGN KEY ("openedById") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;
ALTER TABLE "payslip_disputes" ADD CONSTRAINT "payslip_disputes_resolvedById_fkey" FOREIGN KEY ("resolvedById") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;
ALTER TABLE "payslip_disputes" ADD CONSTRAINT "payslip_disputes_closedById_fkey" FOREIGN KEY ("closedById") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;
ALTER TABLE "payslip_dispute_messages" ADD CONSTRAINT "payslip_dispute_messages_disputeId_fkey" FOREIGN KEY ("disputeId") REFERENCES "payslip_disputes"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "payslip_dispute_messages" ADD CONSTRAINT "payslip_dispute_messages_senderId_fkey" FOREIGN KEY ("senderId") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;
