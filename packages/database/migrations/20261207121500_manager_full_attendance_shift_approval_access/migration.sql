-- Ensure the Manager ("manager") role has full visibility and management over
-- shifts, rosters, approvals, and timesheets, while keeping direct punch-time
-- editing ("attendance:update") restricted.

INSERT INTO "permissions" ("id", "key", "module", "description")
VALUES
  (md5('perm:attendance-correction:delete'), 'attendance-correction:delete', 'attendance', 'Delete or withdraw attendance approval requests')
ON CONFLICT ("key") DO NOTHING;

-- Grant full shift, roster, approval, and timesheet permissions to manager if missing
INSERT INTO "role_permissions" ("roleId", "permissionId", "scope")
SELECT r."id", p."id", 'ALL'::"PermissionScope"
FROM "roles" r
JOIN "permissions" p ON p."key" IN (
  'attendance:create',
  'leave:create',
  'attendance-correction:read',
  'attendance-correction:delete',
  'attendance-policy:read',
  'attendance-policy:create',
  'attendance-policy:update',
  'attendance-policy:delete',
  'attendance:face:enroll',
  'timesheet:read',
  'timesheet:create',
  'timesheet:update'
)
WHERE r."code" = 'manager'
ON CONFLICT ("roleId", "permissionId") DO NOTHING;

INSERT INTO "role_permissions" ("roleId", "permissionId", "scope")
SELECT r."id", p."id", 'BRANCH'::"PermissionScope"
FROM "roles" r
JOIN "permissions" p ON p."key" IN (
  'attendance:read',
  'attendance:review',
  'attendance-correction:update',
  'leave:read',
  'leave:update',
  'leave:approve'
)
WHERE r."code" = 'manager'
ON CONFLICT ("roleId", "permissionId") DO NOTHING;

-- Keep direct punch-time editing ("attendance:update") disabled on the manager role
DELETE FROM "role_permissions"
WHERE "roleId" IN (SELECT "id" FROM "roles" WHERE "code" = 'manager')
  AND "permissionId" IN (SELECT "id" FROM "permissions" WHERE "key" = 'attendance:update');
