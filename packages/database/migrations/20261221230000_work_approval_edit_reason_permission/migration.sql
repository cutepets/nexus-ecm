-- Item 1023: add work-approval:edit-reason (sửa lý do/ghi chú phiếu duyệt).
-- Additive & idempotent. Grants are copied only when the permission is newly
-- created, so a grant an administrator later revokes is never restored.
-- Roles that can already edit approval requests (attendance-correction:update
-- or leave:update with BRANCH/ALL scope) receive it; ALL wins over BRANCH.

WITH inserted AS (
  INSERT INTO "permissions" ("id", "key", "module", "description")
  VALUES (
    'perm_' || md5('work-approval:edit-reason'),
    'work-approval:edit-reason',
    'work-approval',
    'Sửa nội dung phiếu duyệt'
  )
  ON CONFLICT ("key") DO NOTHING
  RETURNING "id"
)
INSERT INTO "role_permissions" ("roleId", "permissionId", "scope")
SELECT rp."roleId",
       inserted."id",
       CASE WHEN bool_or(rp."scope" = 'ALL'::"PermissionScope")
            THEN 'ALL'::"PermissionScope"
            ELSE 'BRANCH'::"PermissionScope" END
FROM inserted
CROSS JOIN "role_permissions" AS rp
JOIN "permissions" AS p ON p."id" = rp."permissionId"
WHERE p."key" IN ('attendance-correction:update', 'leave:update')
  AND rp."scope" IN ('ALL'::"PermissionScope", 'BRANCH'::"PermissionScope")
GROUP BY rp."roleId", inserted."id"
ON CONFLICT ("roleId", "permissionId") DO NOTHING;
