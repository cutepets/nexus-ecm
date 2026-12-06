-- Grant employee-history:update = ALL to manager role so managers can open
-- "Cập nhật quá trình làm việc" across employees in the system (restricted in
-- API & UI to "Tạm nghỉ" and "Cho thôi việc").
-- Additive & idempotent.

INSERT INTO "permissions" ("id", "key", "module", "description")
VALUES (
  'perm_' || md5('employee-history:update'),
  'employee-history:update',
  'employee-history',
  'Cập nhật quá trình làm việc của nhân viên'
)
ON CONFLICT ("key") DO UPDATE
SET "description" = COALESCE("permissions"."description", EXCLUDED."description");

INSERT INTO "role_permissions" ("roleId", "permissionId", "scope")
SELECT r."id", p."id", 'ALL'::"PermissionScope"
FROM "roles" AS r
CROSS JOIN "permissions" AS p
WHERE r."code" = 'manager'
  AND p."key" = 'employee-history:update'
ON CONFLICT ("roleId", "permissionId") DO UPDATE
SET "scope" = 'ALL'::"PermissionScope";
