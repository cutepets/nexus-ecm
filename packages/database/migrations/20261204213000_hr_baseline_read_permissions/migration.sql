-- Grant company-wide (ALL) read-only baseline permissions to the HR role
-- so HR accounts can load core navigation, notifications, and employee/branch dropdowns
-- without granting any new write permissions.

-- Ensure the 6 baseline read-only permissions exist in the catalog (idempotent).
WITH catalog(key, module) AS (
  VALUES
    ('dashboard:read', 'dashboard'),
    ('employee:read', 'employee'),
    ('branch:read', 'branch'),
    ('notification:read', 'notification'),
    ('attendance:read', 'attendance'),
    ('leave:read', 'leave')
)
INSERT INTO "permissions" ("id", "key", "module")
SELECT 'perm_' || md5(catalog.key), catalog.key, catalog.module
FROM catalog
ON CONFLICT ("key") DO NOTHING;

-- Grant the 6 read-only baseline permissions to the HR role with scope ALL (idempotent).
INSERT INTO "role_permissions" ("roleId", "permissionId", "scope")
SELECT roles."id", permissions."id", 'ALL'::"PermissionScope"
FROM "roles" AS roles
CROSS JOIN "permissions" AS permissions
WHERE (roles."code" = 'hr' OR upper(roles."name") = 'HR')
  AND permissions."key" IN (
    'dashboard:read',
    'employee:read',
    'branch:read',
    'notification:read',
    'attendance:read',
    'leave:read'
  )
ON CONFLICT ("roleId", "permissionId") DO NOTHING;
