-- CreateEnum
CREATE TYPE "CheckoutReminderStage" AS ENUM ('SHIFT_END', 'OVERDUE_15M');

-- CreateTable
CREATE TABLE "attendance_checkout_reminder_dispatches" (
    "id" TEXT NOT NULL,
    "attendanceSessionId" TEXT NOT NULL,
    "attendanceId" TEXT NOT NULL,
    "employeeId" TEXT NOT NULL,
    "workDate" DATE NOT NULL,
    "shiftSequence" INTEGER NOT NULL,
    "stage" "CheckoutReminderStage" NOT NULL,
    "channel" VARCHAR(32) NOT NULL DEFAULT 'in-app',
    "shiftEndAt" TIMESTAMP(3) NOT NULL,
    "sentAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "metadata" JSONB,

    CONSTRAINT "attendance_checkout_reminder_dispatches_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "attendance_checkout_reminder_dispatches_attendanceSessionId_key" ON "attendance_checkout_reminder_dispatches"("attendanceSessionId", "stage", "channel");

-- CreateIndex
CREATE INDEX "attendance_checkout_reminder_dispatches_employeeId_workDate_idx" ON "attendance_checkout_reminder_dispatches"("employeeId", "workDate");

-- CreateIndex
CREATE INDEX "attendance_checkout_reminder_dispatches_sentAt_idx" ON "attendance_checkout_reminder_dispatches"("sentAt");

-- AddForeignKey
ALTER TABLE "attendance_checkout_reminder_dispatches" ADD CONSTRAINT "attendance_checkout_reminder_dispatches_attendanceSessionI_fkey" FOREIGN KEY ("attendanceSessionId") REFERENCES "attendance_sessions"("id") ON DELETE CASCADE ON UPDATE CASCADE;
