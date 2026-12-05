-- Tighten default template role permission scopes so employee reads only SELF
-- and manager operations/reads are scoped to BRANCH where supported.

UPDATE "role_permissions" AS rp
SET "scope" = 'SELF'::"PermissionScope"
FROM "roles" AS r,
     "permissions" AS p
WHERE rp."roleId" = r."id"
  AND rp."permissionId" = p."id"
  AND r."code" = 'employee'
  AND p."key" IN (
    'employee:read',
    'attendance:read',
    'leave:read',
    'payroll-adjustment:read',
    'payslip:read',
    'task:read',
    'document:read'
  )
  AND rp."scope" <> 'SELF'::"PermissionScope";

UPDATE "role_permissions" AS rp
SET "scope" = 'BRANCH'::"PermissionScope"
FROM "roles" AS r,
     "permissions" AS p
WHERE rp."roleId" = r."id"
  AND rp."permissionId" = p."id"
  AND r."code" = 'manager'
  AND p."key" IN (
    'employee:read',
    'attendance:read',
    'attendance:review',
    'leave:read',
    'leave:approve',
    'project:read',
    'task:read',
    'document:read',
    'payroll-adjustment:read',
    'payroll-adjustment:create',
    'payroll-adjustment:update',
    'payroll-adjustment:review',
    'payroll-adjustment:approve',
    'payroll-adjustment:collect',
    'payslip:read',
    'payslip:confirm',
    'payslip:update'
  )
  AND rp."scope" = 'ALL'::"PermissionScope";
