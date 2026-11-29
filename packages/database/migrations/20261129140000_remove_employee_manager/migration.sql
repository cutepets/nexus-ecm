ALTER TABLE "employees" DROP CONSTRAINT IF EXISTS "employees_managerId_fkey";
ALTER TABLE "employees" DROP COLUMN IF EXISTS "managerId";
