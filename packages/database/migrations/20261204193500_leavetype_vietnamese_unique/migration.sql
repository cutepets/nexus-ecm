-- Standardize legacy Indonesian leave type names to Vietnamese,
-- deduplicate existing leave_types safely while preserving all references,
-- and enforce uniqueness on leave_types(name).

-- (a) Standardize legacy names to Vietnamese
UPDATE "leave_types"
SET "name" = CASE "name"
  WHEN 'Cuti Tahunan' THEN 'Nghỉ phép năm'
  WHEN 'Izin' THEN 'Nghỉ việc riêng'
  WHEN 'Sakit' THEN 'Nghỉ ốm'
  ELSE "name"
END
WHERE "name" IN ('Cuti Tahunan', 'Izin', 'Sakit');

-- (b) Deduplicate leave_types safely in a single atomic block
DO $$
DECLARE
  v_conflict RECORD;
  v_dup_count INTEGER;
BEGIN
  DROP TABLE IF EXISTS pg_temp._lt_ranked;
  CREATE TEMP TABLE _lt_ranked ON COMMIT DROP AS
  WITH ref_counts AS (
    SELECT
      lt."id",
      lt."name",
      (
        (SELECT COUNT(*) FROM "leave_requests" lr WHERE lr."leaveTypeId" = lt."id") +
        (SELECT COUNT(*) FROM "leave_balances" lb WHERE lb."leaveTypeId" = lt."id")
      ) AS ref_count
    FROM "leave_types" lt
  )
  SELECT
    "id",
    "name",
    ref_count,
    ROW_NUMBER() OVER (
      PARTITION BY "name"
      ORDER BY ref_count DESC, "id" ASC
    ) AS rn
  FROM ref_counts;

  DROP TABLE IF EXISTS pg_temp._lt_dedup_map;
  CREATE TEMP TABLE _lt_dedup_map ON COMMIT DROP AS
  SELECT
    d."id" AS duplicate_id,
    k."id" AS keeper_id,
    k."name" AS leave_type_name
  FROM _lt_ranked d
  JOIN _lt_ranked k
    ON k."name" = d."name"
   AND k.rn = 1
  WHERE d.rn > 1;

  -- Normalize attributes on kept rows for the 3 standard Vietnamese leave types
  UPDATE "leave_types" lt
  SET
    "defaultQuota" = CASE lt."name"
      WHEN 'Nghỉ phép năm' THEN 12
      WHEN 'Nghỉ việc riêng' THEN 0
      WHEN 'Nghỉ ốm' THEN 0
      ELSE lt."defaultQuota"
    END,
    "requiresDoc" = CASE lt."name"
      WHEN 'Nghỉ phép năm' THEN false
      WHEN 'Nghỉ việc riêng' THEN false
      WHEN 'Nghỉ ốm' THEN true
      ELSE lt."requiresDoc"
    END
  FROM _lt_ranked k
  WHERE lt."id" = k."id"
    AND k.rn = 1
    AND lt."name" IN ('Nghỉ phép năm', 'Nghỉ việc riêng', 'Nghỉ ốm');

  -- Repoint all leave_requests from duplicate leave_type IDs to keeper IDs
  UPDATE "leave_requests" lr
  SET "leaveTypeId" = m.keeper_id
  FROM _lt_dedup_map m
  WHERE lr."leaveTypeId" = m.duplicate_id;

  -- Safely merge any leave_balances that would collide on (employeeId, leaveTypeId, year)
  FOR v_conflict IN
    WITH mapped_balances AS (
      SELECT
        lb."id",
        lb."employeeId",
        COALESCE(m.keeper_id, lb."leaveTypeId") AS target_leave_type_id,
        lb."year",
        lb."allocated",
        lb."used",
        (lb."leaveTypeId" = COALESCE(m.keeper_id, lb."leaveTypeId")) AS is_keeper_row
      FROM "leave_balances" lb
      LEFT JOIN _lt_dedup_map m
        ON m.duplicate_id = lb."leaveTypeId"
    ),
    grouped AS (
      SELECT
        "employeeId",
        target_leave_type_id,
        "year",
        COUNT(*) AS row_count,
        MIN("allocated") AS min_allocated,
        MAX("allocated") AS max_allocated,
        MIN("used") AS min_used,
        SUM("used")::INTEGER AS total_used
      FROM mapped_balances
      GROUP BY "employeeId", target_leave_type_id, "year"
      HAVING COUNT(*) > 1
    )
    SELECT
      g."employeeId",
      g.target_leave_type_id,
      g."year",
      g.min_allocated,
      g.max_allocated,
      g.min_used,
      g.total_used,
      (
        SELECT mb."id"
        FROM mapped_balances mb
        WHERE mb."employeeId" = g."employeeId"
          AND mb.target_leave_type_id = g.target_leave_type_id
          AND mb."year" = g."year"
        ORDER BY mb.is_keeper_row DESC, mb."id" ASC
        LIMIT 1
      ) AS survivor_id
    FROM grouped g
  LOOP
    IF v_conflict.min_allocated < 0 OR v_conflict.min_used < 0 THEN
      RAISE EXCEPTION 'Invalid negative leave_balances values for employeeId=%, leaveTypeId=%, year=%',
        v_conflict."employeeId", v_conflict.target_leave_type_id, v_conflict."year";
    END IF;

    IF v_conflict.max_allocated > 0 AND v_conflict.total_used > v_conflict.max_allocated THEN
      RAISE EXCEPTION 'Conflicting leave_balances merge overflow (used=% > allocated=%) for employeeId=%, leaveTypeId=%, year=%',
        v_conflict.total_used, v_conflict.max_allocated, v_conflict."employeeId", v_conflict.target_leave_type_id, v_conflict."year";
    END IF;

    -- Remove colliding duplicate balance rows first before updating the survivor
    DELETE FROM "leave_balances" lb
    WHERE lb."employeeId" = v_conflict."employeeId"
      AND lb."year" = v_conflict."year"
      AND lb."id" <> v_conflict.survivor_id
      AND (
        lb."leaveTypeId" = v_conflict.target_leave_type_id
        OR lb."leaveTypeId" IN (
          SELECT m.duplicate_id
          FROM _lt_dedup_map m
          WHERE m.keeper_id = v_conflict.target_leave_type_id
        )
      );

    -- Update surviving balance row with merged values and keeper leaveTypeId
    UPDATE "leave_balances"
    SET
      "leaveTypeId" = v_conflict.target_leave_type_id,
      "allocated" = v_conflict.max_allocated,
      "used" = v_conflict.total_used
    WHERE "id" = v_conflict.survivor_id;
  END LOOP;

  -- Repoint all remaining non-colliding leave_balances from duplicate IDs to keeper IDs
  UPDATE "leave_balances" lb
  SET "leaveTypeId" = m.keeper_id
  FROM _lt_dedup_map m
  WHERE lb."leaveTypeId" = m.duplicate_id;

  -- Delete all duplicate leave_types rows
  DELETE FROM "leave_types" lt
  USING _lt_dedup_map m
  WHERE lt."id" = m.duplicate_id;

  -- Final safety assertion: no duplicate leave_types.name may remain
  SELECT COUNT(*)
  INTO v_dup_count
  FROM (
    SELECT "name"
    FROM "leave_types"
    GROUP BY "name"
    HAVING COUNT(*) > 1
  ) dup;

  IF v_dup_count > 0 THEN
    RAISE EXCEPTION 'Deduplication failed: % duplicate leave_types.name group(s) remain', v_dup_count;
  END IF;
END $$;

-- (c) Enforce uniqueness on leave_types.name
CREATE UNIQUE INDEX "leave_types_name_key" ON "leave_types"("name");
