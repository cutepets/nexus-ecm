-- Payroll Stage 2a (Item 216):
-- 1. Extended PayslipStatus (CONFIRMED, DEBT, NOT_PAID) & PaymentMethod & PayslipHistoryAction
-- 2. Additive confirmation/payment/debt/not-paid/feedback columns on payslips
-- 3. Additive structured history columns (isOnBehalf, note, changes) on payslip_histories
-- 4. Independent salary_advances table + 1-to-1 link on payslip_line_items
-- 5. Monthly payroll_periods lock table + maxSalaryAdvancePercent on payroll_settings

-- CreateEnum
CREATE TYPE "PaymentMethod" AS ENUM ('CASH', 'BANK_TRANSFER');

-- CreateEnum
CREATE TYPE "SalaryAdvanceStatus" AS ENUM ('ACTIVE', 'CANCELLED');

-- CreateEnum
CREATE TYPE "PayrollPeriodStatus" AS ENUM ('OPEN', 'LOCKED');

-- AlterEnum
ALTER TYPE "PayslipStatus" ADD VALUE IF NOT EXISTS 'CONFIRMED';
ALTER TYPE "PayslipStatus" ADD VALUE IF NOT EXISTS 'DEBT';
ALTER TYPE "PayslipStatus" ADD VALUE IF NOT EXISTS 'NOT_PAID';

-- AlterEnum
ALTER TYPE "PayslipHistoryAction" ADD VALUE IF NOT EXISTS 'EMPLOYEE_CONFIRMED';
ALTER TYPE "PayslipHistoryAction" ADD VALUE IF NOT EXISTS 'FEEDBACK';
ALTER TYPE "PayslipHistoryAction" ADD VALUE IF NOT EXISTS 'PARTIAL_PAID';
ALTER TYPE "PayslipHistoryAction" ADD VALUE IF NOT EXISTS 'MARKED_DEBT';
ALTER TYPE "PayslipHistoryAction" ADD VALUE IF NOT EXISTS 'MARKED_NOT_PAID';
ALTER TYPE "PayslipHistoryAction" ADD VALUE IF NOT EXISTS 'SALARY_ADVANCE_SYNC';

-- AlterTable: payroll_settings
ALTER TABLE "payroll_settings"
  ADD COLUMN IF NOT EXISTS "maxSalaryAdvancePercent" DECIMAL(5,2) DEFAULT 50.00;

-- AlterTable: payslips
ALTER TABLE "payslips"
  ADD COLUMN IF NOT EXISTS "remainingDebtAmount" DECIMAL(18,2) NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS "isPartialPayment" BOOLEAN NOT NULL DEFAULT false,
  ADD COLUMN IF NOT EXISTS "paymentMethod" "PaymentMethod",
  ADD COLUMN IF NOT EXISTS "paymentNote" TEXT,
  ADD COLUMN IF NOT EXISTS "confirmedAt" TIMESTAMP(3),
  ADD COLUMN IF NOT EXISTS "confirmedById" TEXT,
  ADD COLUMN IF NOT EXISTS "confirmedOnBehalf" BOOLEAN NOT NULL DEFAULT false,
  ADD COLUMN IF NOT EXISTS "confirmReason" TEXT,
  ADD COLUMN IF NOT EXISTS "debtMarkedAt" TIMESTAMP(3),
  ADD COLUMN IF NOT EXISTS "debtMarkedById" TEXT,
  ADD COLUMN IF NOT EXISTS "debtNote" TEXT,
  ADD COLUMN IF NOT EXISTS "notPaidAt" TIMESTAMP(3),
  ADD COLUMN IF NOT EXISTS "notPaidById" TEXT,
  ADD COLUMN IF NOT EXISTS "notPaidReason" TEXT,
  ADD COLUMN IF NOT EXISTS "feedbackAt" TIMESTAMP(3),
  ADD COLUMN IF NOT EXISTS "feedbackById" TEXT,
  ADD COLUMN IF NOT EXISTS "feedbackNote" TEXT;

-- AlterTable: payslip_line_items
ALTER TABLE "payslip_line_items"
  ADD COLUMN IF NOT EXISTS "salary_advance_id" TEXT;

-- AlterTable: payslip_histories
ALTER TABLE "payslip_histories"
  ADD COLUMN IF NOT EXISTS "isOnBehalf" BOOLEAN NOT NULL DEFAULT false,
  ADD COLUMN IF NOT EXISTS "note" TEXT,
  ADD COLUMN IF NOT EXISTS "changes" JSONB;

-- CreateTable: salary_advances
CREATE TABLE IF NOT EXISTS "salary_advances" (
    "id" TEXT NOT NULL,
    "employeeId" TEXT NOT NULL,
    "branchId" TEXT,
    "year" INTEGER NOT NULL,
    "month" INTEGER NOT NULL,
    "payrollMonth" TEXT NOT NULL,
    "amount" DECIMAL(18,2) NOT NULL,
    "reason" TEXT NOT NULL,
    "advanceDate" DATE NOT NULL,
    "paymentMethod" "PaymentMethod" NOT NULL DEFAULT 'CASH',
    "note" TEXT,
    "status" "SalaryAdvanceStatus" NOT NULL DEFAULT 'ACTIVE',
    "payslipId" TEXT,
    "createdById" TEXT,
    "updatedById" TEXT,
    "cancelledById" TEXT,
    "cancelReason" TEXT,
    "cancelledAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "salary_advances_pkey" PRIMARY KEY ("id")
);

-- CreateTable: payroll_periods
CREATE TABLE IF NOT EXISTS "payroll_periods" (
    "id" TEXT NOT NULL,
    "year" INTEGER NOT NULL,
    "month" INTEGER NOT NULL,
    "payrollMonth" TEXT NOT NULL,
    "status" "PayrollPeriodStatus" NOT NULL DEFAULT 'OPEN',
    "lockedAt" TIMESTAMP(3),
    "lockedById" TEXT,
    "lockNote" TEXT,
    "unlockedAt" TIMESTAMP(3),
    "unlockedById" TEXT,
    "unlockReason" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "payroll_periods_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX IF NOT EXISTS "payslip_line_items_salary_advance_id_key" ON "payslip_line_items"("salary_advance_id");

CREATE INDEX IF NOT EXISTS "salary_advances_employeeId_payrollMonth_status_idx" ON "salary_advances"("employeeId", "payrollMonth", "status");
CREATE INDEX IF NOT EXISTS "salary_advances_payrollMonth_status_idx" ON "salary_advances"("payrollMonth", "status");
CREATE INDEX IF NOT EXISTS "salary_advances_branchId_payrollMonth_idx" ON "salary_advances"("branchId", "payrollMonth");
CREATE INDEX IF NOT EXISTS "salary_advances_payslipId_idx" ON "salary_advances"("payslipId");
CREATE INDEX IF NOT EXISTS "salary_advances_year_month_idx" ON "salary_advances"("year", "month");

CREATE UNIQUE INDEX IF NOT EXISTS "payroll_periods_payrollMonth_key" ON "payroll_periods"("payrollMonth");
CREATE INDEX IF NOT EXISTS "payroll_periods_year_month_idx" ON "payroll_periods"("year", "month");
CREATE INDEX IF NOT EXISTS "payroll_periods_status_payrollMonth_idx" ON "payroll_periods"("status", "payrollMonth");

-- AddForeignKey
ALTER TABLE "payslips" ADD CONSTRAINT "payslips_confirmedById_fkey" FOREIGN KEY ("confirmedById") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;
ALTER TABLE "payslips" ADD CONSTRAINT "payslips_debtMarkedById_fkey" FOREIGN KEY ("debtMarkedById") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;
ALTER TABLE "payslips" ADD CONSTRAINT "payslips_notPaidById_fkey" FOREIGN KEY ("notPaidById") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;
ALTER TABLE "payslips" ADD CONSTRAINT "payslips_feedbackById_fkey" FOREIGN KEY ("feedbackById") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;

ALTER TABLE "payslip_line_items" ADD CONSTRAINT "payslip_line_items_salary_advance_id_fkey" FOREIGN KEY ("salary_advance_id") REFERENCES "salary_advances"("id") ON DELETE CASCADE ON UPDATE CASCADE;

ALTER TABLE "salary_advances" ADD CONSTRAINT "salary_advances_employeeId_fkey" FOREIGN KEY ("employeeId") REFERENCES "employees"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "salary_advances" ADD CONSTRAINT "salary_advances_branchId_fkey" FOREIGN KEY ("branchId") REFERENCES "branches"("id") ON DELETE SET NULL ON UPDATE CASCADE;
ALTER TABLE "salary_advances" ADD CONSTRAINT "salary_advances_payslipId_fkey" FOREIGN KEY ("payslipId") REFERENCES "payslips"("id") ON DELETE SET NULL ON UPDATE CASCADE;
ALTER TABLE "salary_advances" ADD CONSTRAINT "salary_advances_createdById_fkey" FOREIGN KEY ("createdById") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;
ALTER TABLE "salary_advances" ADD CONSTRAINT "salary_advances_updatedById_fkey" FOREIGN KEY ("updatedById") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;
ALTER TABLE "salary_advances" ADD CONSTRAINT "salary_advances_cancelledById_fkey" FOREIGN KEY ("cancelledById") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;

ALTER TABLE "payroll_periods" ADD CONSTRAINT "payroll_periods_lockedById_fkey" FOREIGN KEY ("lockedById") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;
ALTER TABLE "payroll_periods" ADD CONSTRAINT "payroll_periods_unlockedById_fkey" FOREIGN KEY ("unlockedById") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;
