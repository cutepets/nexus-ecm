INSERT INTO "permissions" ("id", "key", "module")
VALUES ('perm_' || md5('announcement:create'), 'announcement:create', 'announcement')
ON CONFLICT ("key") DO UPDATE SET "module" = EXCLUDED."module";

INSERT INTO "role_permissions" ("roleId", "permissionId")
SELECT roles."id", permissions."id"
FROM "roles" AS roles
CROSS JOIN "permissions" AS permissions
WHERE (roles."code" = 'manager' OR upper(roles."name") = 'MANAGER')
  AND permissions."key" = 'announcement:create'
ON CONFLICT ("roleId", "permissionId") DO NOTHING;
