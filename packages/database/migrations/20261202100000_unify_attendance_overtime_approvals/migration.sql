-- Preserve legacy overtime requests as overtime items in the attendance approval flow.
WITH legacy_overtime AS (
  SELECT
    request."attendanceId",
    request."requestedMinutes",
    request."reason",
    request."status"::text AS decision,
    request."reviewedAt",
    request."reviewedById",
    request."reviewNote",
    CASE
      WHEN jsonb_typeof(attendance."approvalUpdate") = 'object'
        THEN attendance."approvalUpdate"
      ELSE '{}'::jsonb
    END AS approval_update,
    CASE
      WHEN jsonb_typeof(attendance."approvalUpdate" -> 'items') = 'array'
        THEN attendance."approvalUpdate" -> 'items'
      ELSE '[]'::jsonb
    END AS prior_items
  FROM "attendance_overtime_requests" request
  JOIN "attendances" attendance ON attendance."id" = request."attendanceId"
), migrated AS (
  SELECT
    legacy_overtime.*,
    CASE
      WHEN EXISTS (
        SELECT 1 FROM jsonb_array_elements(prior_items) AS existing(item)
        WHERE existing.item ->> 'type' = 'OVERTIME'
      ) THEN (
        SELECT jsonb_agg(
          CASE WHEN entry.item ->> 'type' = 'OVERTIME' THEN
            entry.item || jsonb_build_object(
              'decision', decision,
              'overtimeMinutes', COALESCE((entry.item ->> 'overtimeMinutes')::integer, "requestedMinutes"),
              'note', COALESCE(entry.item ->> 'note', reason)
            ) || CASE WHEN decision = 'APPROVED'
              THEN jsonb_build_object('overtimeApprovedMinutes', "requestedMinutes")
              ELSE '{}'::jsonb
            END
          ELSE entry.item END
        )
        FROM jsonb_array_elements(prior_items) AS entry(item)
      )
      ELSE prior_items || jsonb_build_array(
        jsonb_build_object(
          'type', 'OVERTIME',
          'decision', decision,
          'overtimeMinutes', "requestedMinutes",
          'note', reason
        ) || CASE WHEN decision = 'APPROVED'
          THEN jsonb_build_object('overtimeApprovedMinutes', "requestedMinutes")
          ELSE '{}'::jsonb
        END
      )
    END AS all_items
  FROM legacy_overtime
)
UPDATE "attendances" attendance
SET
  "approvalUpdate" = jsonb_set(migrated.approval_update, '{items}', migrated.all_items, true),
  "approvalStatus" = CASE
    WHEN EXISTS (
        SELECT 1 FROM jsonb_array_elements(migrated.all_items) AS pending_item(item)
        WHERE pending_item.item ->> 'decision' = 'PENDING'
    ) THEN 'PENDING'::"AttendanceApprovalStatus"
    WHEN EXISTS (
      SELECT 1 FROM jsonb_array_elements(migrated.all_items) AS approved_item(item)
      WHERE approved_item.item ->> 'decision' = 'APPROVED'
    ) THEN 'APPROVED'::"AttendanceApprovalStatus"
    ELSE 'REJECTED'::"AttendanceApprovalStatus"
  END,
  "approvalRequestNote" = COALESCE(attendance."approvalRequestNote", migrated.reason),
  "approvalReviewedAt" = CASE
    WHEN migrated.decision = 'PENDING' THEN NULL
    ELSE COALESCE(attendance."approvalReviewedAt", migrated."reviewedAt")
  END,
  "approvalReviewedById" = CASE
    WHEN migrated.decision = 'PENDING' THEN NULL
    ELSE COALESCE(attendance."approvalReviewedById", migrated."reviewedById")
  END,
  "approvalReviewNote" = COALESCE(attendance."approvalReviewNote", migrated."reviewNote")
FROM migrated
WHERE attendance."id" = migrated."attendanceId";

DROP TABLE "attendance_overtime_requests";
DROP TYPE "AttendanceOvertimeStatus";
