-- Item 160: Add leave:update permission and align manager default scopes
-- (employee:read = ALL, attendance-correction:update = BRANCH, leave:update = BRANCH).
-- Additive & idempotent.

-- 1. Ensure leave:update (and related permissions) exist in the catalog.
INSERT INTO "permissions" ("id", "key", "module", "description")
VALUES (
  'perm_' || md5('leave:update'),
  'leave:update',
  'leave',
  'Chỉnh sửa nội dung đơn nghỉ phép của nhân viên'
)
ON CONFLICT ("key") DO UPDATE
SET "description" = COALESCE("permissions"."description", EXCLUDED."description");

INSERT INTO "permissions" ("id", "key", "module", "description")
VALUES (
  'perm_' || md5('attendance-correction:update'),
  'attendance-correction:update',
  'attendance-correction',
  'Chỉnh sửa nội dung phiếu duyệt chấm công của nhân viên'
)
ON CONFLICT ("key") DO UPDATE
SET "description" = COALESCE("permissions"."description", EXCLUDED."description");

-- 2. Grant leave:update = ALL to admin role.
INSERT INTO "role_permissions" ("roleId", "permissionId", "scope")
SELECT r."id", p."id", 'ALL'::"PermissionScope"
FROM "roles" AS r
CROSS JOIN "permissions" AS p
WHERE (r."code" = 'admin' OR upper(r."name") = 'ADMIN')
  AND p."key" = 'leave:update'
ON CONFLICT ("roleId", "permissionId") DO UPDATE
SET "scope" = 'ALL'::"PermissionScope";

-- 3. Update manager default permissions per owner decision (Item 160 Section 8):
--    - employee:read = ALL
--    - attendance-correction:update = BRANCH
--    - leave:update = BRANCH
INSERT INTO "role_permissions" ("roleId", "permissionId", "scope")
SELECT r."id", p."id", 'ALL'::"PermissionScope"
FROM "roles" AS r
CROSS JOIN "permissions" AS p
WHERE r."code" = 'manager'
  AND p."key" = 'employee:read'
ON CONFLICT ("roleId", "permissionId") DO UPDATE
SET "scope" = 'ALL'::"PermissionScope";

INSERT INTO "role_permissions" ("roleId", "permissionId", "scope")
SELECT r."id", p."id", 'BRANCH'::"PermissionScope"
FROM "roles" AS r
CROSS JOIN "permissions" AS p
WHERE r."code" = 'manager'
  AND p."key" IN ('attendance-correction:update', 'leave:update')
ON CONFLICT ("roleId", "permissionId") DO UPDATE
SET "scope" = 'BRANCH'::"PermissionScope";
