-- CreateTable
CREATE TABLE IF NOT EXISTS "attendance_incident_counters" (
    "id" TEXT NOT NULL,
    "employeeId" TEXT NOT NULL,
    "workDate" DATE NOT NULL,
    "incidentType" TEXT NOT NULL,
    "failureCount" INTEGER NOT NULL DEFAULT 0,
    "appliesTo" TEXT,
    "branchId" TEXT,
    "branchLocationId" TEXT,
    "workScheduleId" TEXT,
    "lastFailedAt" TIMESTAMP(3) NOT NULL,
    "lastErrorDetail" JSONB,
    "resetAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "attendance_incident_counters_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX IF NOT EXISTS "attendance_incident_counters_employeeId_workDate_incidentType_key" ON "attendance_incident_counters"("employeeId", "workDate", "incidentType");

-- CreateIndex
CREATE INDEX IF NOT EXISTS "attendance_incident_counters_employeeId_workDate_idx" ON "attendance_incident_counters"("employeeId", "workDate");

-- AddForeignKey
DO $$
BEGIN
    IF NOT EXISTS (
        SELECT 1
        FROM pg_constraint
        WHERE conname = 'attendance_incident_counters_employeeId_fkey'
    ) THEN
        ALTER TABLE "attendance_incident_counters"
            ADD CONSTRAINT "attendance_incident_counters_employeeId_fkey"
            FOREIGN KEY ("employeeId") REFERENCES "employees"("id")
            ON DELETE CASCADE ON UPDATE CASCADE;
    END IF;
END $$;
