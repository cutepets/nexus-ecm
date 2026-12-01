-- Split management actions that previously shared employee/attendance review grants.
WITH catalog(key, module) AS (
  VALUES
    ('department:create', 'department'),
    ('department:update', 'department'),
    ('department:delete', 'department'),
    ('position:create', 'position'),
    ('position:update', 'position'),
    ('position:delete', 'position'),
    ('timesheet:read', 'timesheet'),
    ('timesheet:create', 'timesheet'),
    ('timesheet:update', 'timesheet'),
    ('timesheet:delete', 'timesheet'),
    ('employee:manage:update', 'employee'),
    ('employee-history:update', 'employee-history'),
    ('employee-assets:update', 'employee-assets'),
    ('employee-assets:delete', 'employee-assets'),
    ('company:read', 'company'),
    ('company:update', 'company'),
    ('storage:read', 'storage'),
    ('storage:update', 'storage'),
    ('archive:update', 'archive'),
    ('security:read', 'security'),
    ('security:update', 'security'),
    ('announcement:create', 'announcement')
)
INSERT INTO "permissions" ("id", "key", "module")
SELECT 'perm_' || md5(catalog.key), catalog.key, catalog.module
FROM catalog
ON CONFLICT ("key") DO UPDATE SET "module" = EXCLUDED."module";

-- Preserve each role's existing scope while moving organization CRUD out of employee CRUD.
INSERT INTO "role_permissions" ("roleId", "permissionId", "scope")
SELECT grants."roleId", target."id", grants."scope"
FROM "role_permissions" grants
JOIN "permissions" source ON source."id" = grants."permissionId"
JOIN "permissions" target ON target."key" =
  CASE source."key"
    WHEN 'employee:create' THEN 'department:create'
    WHEN 'employee:update' THEN 'department:update'
    WHEN 'employee:delete' THEN 'department:delete'
  END
WHERE source."key" IN ('employee:create', 'employee:update', 'employee:delete')
  AND grants."scope" = 'ALL'
ON CONFLICT ("roleId", "permissionId") DO NOTHING;

INSERT INTO "role_permissions" ("roleId", "permissionId", "scope")
SELECT grants."roleId", target."id", grants."scope"
FROM "role_permissions" grants
JOIN "permissions" source ON source."id" = grants."permissionId"
JOIN "permissions" target ON target."key" =
  CASE source."key"
    WHEN 'employee:create' THEN 'position:create'
    WHEN 'employee:update' THEN 'position:update'
    WHEN 'employee:delete' THEN 'position:delete'
  END
WHERE source."key" IN ('employee:create', 'employee:update', 'employee:delete')
  AND grants."scope" = 'ALL'
ON CONFLICT ("roleId", "permissionId") DO NOTHING;

-- Existing attendance reviewers already used all timesheet endpoints. Copy their scope
-- to the new dedicated keys; future assignments can now separate the two capabilities.
INSERT INTO "role_permissions" ("roleId", "permissionId", "scope")
SELECT grants."roleId", target."id", grants."scope"
FROM "role_permissions" grants
JOIN "permissions" source ON source."id" = grants."permissionId" AND source."key" = 'attendance:review'
JOIN "permissions" target ON target."key" IN ('timesheet:read', 'timesheet:create', 'timesheet:update', 'timesheet:delete')
WHERE grants."scope" = 'ALL'
ON CONFLICT ("roleId", "permissionId") DO NOTHING;


-- Preserve existing employee update access for these newly independent operations.
INSERT INTO "role_permissions" ("roleId", "permissionId", "scope")
SELECT grants."roleId", target."id", grants."scope"
FROM "role_permissions" grants
JOIN "permissions" source ON source."id" = grants."permissionId" AND source."key" = 'employee:update'
JOIN "permissions" target ON target."key" IN ('employee-history:update', 'employee-assets:update')
WHERE grants."scope" = 'ALL'
ON CONFLICT ("roleId", "permissionId") DO NOTHING;

-- Existing employee update included document deletion; retain that access explicitly.
INSERT INTO "role_permissions" ("roleId", "permissionId", "scope")
SELECT grants."roleId", target."id", grants."scope"
FROM "role_permissions" grants
JOIN "permissions" source ON source."id" = grants."permissionId" AND source."key" = 'employee:update'
JOIN "permissions" target ON target."key" = 'employee-assets:delete'
WHERE grants."scope" = 'ALL'
ON CONFLICT ("roleId", "permissionId") DO NOTHING;

-- Split employee profile management from employee self-service edits.
INSERT INTO "role_permissions" ("roleId", "permissionId", "scope")
SELECT grants."roleId", target."id", grants."scope"
FROM "role_permissions" grants
JOIN "permissions" source ON source."id" = grants."permissionId" AND source."key" = 'employee:update'
JOIN "permissions" target ON target."key" = 'employee:manage:update'
WHERE grants."scope" IN ('ALL', 'BRANCH')
ON CONFLICT ("roleId", "permissionId") DO NOTHING;

-- Preserve existing configuration access while making each setting area independently grantable.
INSERT INTO "role_permissions" ("roleId", "permissionId", "scope")
SELECT grants."roleId", target."id", grants."scope"
FROM "role_permissions" grants
JOIN "permissions" source ON source."id" = grants."permissionId"
JOIN "permissions" target ON
  (source."key" = 'settings:read' AND target."key" IN ('company:read', 'storage:read', 'security:read')) OR
  (source."key" = 'settings:update' AND target."key" IN ('company:update', 'storage:update', 'archive:update', 'security:update'))
WHERE source."key" IN ('settings:read', 'settings:update')
  AND grants."scope" = 'ALL'
ON CONFLICT ("roleId", "permissionId") DO NOTHING;
