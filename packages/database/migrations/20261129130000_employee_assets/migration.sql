CREATE TABLE "employee_assets" (
  "id" TEXT NOT NULL,
  "employeeId" TEXT NOT NULL,
  "name" TEXT NOT NULL,
  "category" TEXT,
  "imageUrl" TEXT,
  "quantity" INTEGER NOT NULL DEFAULT 1,
  "condition" TEXT,
  "note" TEXT,
  "issuedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "returnedAt" TIMESTAMP(3),
  "issuedByUserId" TEXT,
  "returnedByUserId" TEXT,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMP(3) NOT NULL,
  CONSTRAINT "employee_assets_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "employee_assets_employeeId_fkey" FOREIGN KEY ("employeeId") REFERENCES "employees"("id") ON DELETE CASCADE ON UPDATE CASCADE
);
CREATE INDEX "employee_assets_employeeId_issuedAt_idx" ON "employee_assets"("employeeId", "issuedAt");
CREATE INDEX "employee_assets_employeeId_returnedAt_idx" ON "employee_assets"("employeeId", "returnedAt");
