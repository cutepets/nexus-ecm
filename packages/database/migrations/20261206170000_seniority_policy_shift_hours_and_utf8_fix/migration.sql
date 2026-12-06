-- 1. Add seniorityAllowancePerYear to employment_type_policies & payroll_settings
ALTER TABLE "employment_type_policies"
  ADD COLUMN IF NOT EXISTS "seniorityAllowancePerYear" DECIMAL(18, 2) NOT NULL DEFAULT 0;

ALTER TABLE "payroll_settings"
  ADD COLUMN IF NOT EXISTS "fullTimeSeniorityAllowancePerYear" DECIMAL(18, 2) NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS "partTimeSeniorityAllowancePerYear" DECIMAL(18, 2) NOT NULL DEFAULT 0;

-- 2. Sync employee_compensations.hoursPerWorkUnit from each employee's active fixed WorkSchedule
WITH schedule_hours AS (
  SELECT
    wsa."employeeId",
    ROUND(
      (
        (
          CASE
            WHEN (split_part(ws."endTime", ':', 1)::int * 60 + split_part(ws."endTime", ':', 2)::int)
               > (split_part(ws."startTime", ':', 1)::int * 60 + split_part(ws."startTime", ':', 2)::int)
            THEN (split_part(ws."endTime", ':', 1)::int * 60 + split_part(ws."endTime", ':', 2)::int)
               - (split_part(ws."startTime", ':', 1)::int * 60 + split_part(ws."startTime", ':', 2)::int)
            ELSE (split_part(ws."endTime", ':', 1)::int * 60 + split_part(ws."endTime", ':', 2)::int) + 1440
               - (split_part(ws."startTime", ':', 1)::int * 60 + split_part(ws."startTime", ':', 2)::int)
          END
        )
        +
        COALESCE(
          CASE
            WHEN ws."secondStartTime" IS NOT NULL AND ws."secondEndTime" IS NOT NULL THEN
              CASE
                WHEN (split_part(ws."secondEndTime", ':', 1)::int * 60 + split_part(ws."secondEndTime", ':', 2)::int)
                   > (split_part(ws."secondStartTime", ':', 1)::int * 60 + split_part(ws."secondStartTime", ':', 2)::int)
                THEN (split_part(ws."secondEndTime", ':', 1)::int * 60 + split_part(ws."secondEndTime", ':', 2)::int)
                   - (split_part(ws."secondStartTime", ':', 1)::int * 60 + split_part(ws."secondStartTime", ':', 2)::int)
                ELSE (split_part(ws."secondEndTime", ':', 1)::int * 60 + split_part(ws."secondEndTime", ':', 2)::int) + 1440
                   - (split_part(ws."secondStartTime", ':', 1)::int * 60 + split_part(ws."secondStartTime", ':', 2)::int)
              END
            ELSE 0
          END,
          0
        )
      )::numeric / 60.0,
      2
    ) AS shift_hours
  FROM (
    SELECT DISTINCT ON ("employeeId")
      "employeeId",
      "workScheduleId"
    FROM "employee_work_schedule_assignments"
    WHERE "effectiveTo" IS NULL
    ORDER BY "employeeId", "priority" DESC, "effectiveFrom" DESC
  ) wsa
  JOIN "work_schedules" ws ON ws."id" = wsa."workScheduleId"
)
UPDATE "employee_compensations" c
SET
  "hoursPerWorkUnit" = sh.shift_hours,
  "hourlyRate" = CASE
    WHEN c."monthlySalary" IS NOT NULL AND c."monthlySalary" > 0 AND sh.shift_hours > 0
      THEN ROUND(c."monthlySalary" / (30.0 * sh.shift_hours), 2)
    ELSE c."hourlyRate"
  END
FROM schedule_hours sh
WHERE c."employeeId" = sh."employeeId"
  AND sh.shift_hours > 0;

-- 3. Repair Windows-1252 / Latin-1 double-encoded UTF-8 mojibake in employee_compensations.note
DO $$
DECLARE
  rec RECORD;
  ch TEXT;
  code INT;
  raw_bytes BYTEA;
  b INT;
  repaired TEXT;
BEGIN
  FOR rec IN
    SELECT "id", "note"
    FROM "employee_compensations"
    WHERE "note" IS NOT NULL
      AND "note" ~ '(Ã.|Ä.|Æ.|á».|áº.)'
  LOOP
    BEGIN
      raw_bytes := ''::bytea;
      FOR i IN 1..char_length(rec."note") LOOP
        ch := substr(rec."note", i, 1);
        code := ascii(ch);
        b := CASE code
          WHEN 8364 THEN 128 -- €
          WHEN 8218 THEN 130 -- ‚
          WHEN 402  THEN 131 -- ƒ
          WHEN 8222 THEN 132 -- „
          WHEN 8230 THEN 133 -- …
          WHEN 8224 THEN 134 -- †
          WHEN 8225 THEN 135 -- ‡
          WHEN 710  THEN 136 -- ˆ
          WHEN 8240 THEN 137 -- ‰
          WHEN 352  THEN 138 -- Š
          WHEN 8249 THEN 139 -- ‹
          WHEN 338  THEN 140 -- Œ
          WHEN 381  THEN 142 -- Ž
          WHEN 8216 THEN 145 -- ‘
          WHEN 8217 THEN 146 -- ’
          WHEN 8220 THEN 147 -- “
          WHEN 8221 THEN 148 -- ”
          WHEN 8226 THEN 149 -- •
          WHEN 8211 THEN 150 -- –
          WHEN 8212 THEN 151 -- —
          WHEN 732  THEN 152 -- ˜
          WHEN 8482 THEN 153 -- ™
          WHEN 353  THEN 154 -- š
          WHEN 8250 THEN 155 -- ›
          WHEN 339  THEN 156 -- œ
          WHEN 382  THEN 158 -- ž
          WHEN 376  THEN 159 -- Ÿ
          ELSE code
        END;
        IF b < 0 OR b > 255 THEN
          RAISE EXCEPTION 'Out of byte range';
        END IF;
        raw_bytes := raw_bytes || set_byte('\x00'::bytea, 0, b);
      END LOOP;
      repaired := convert_from(raw_bytes, 'UTF8');
      IF repaired IS NOT NULL AND repaired <> rec."note" THEN
        UPDATE "employee_compensations"
        SET "note" = repaired
        WHERE "id" = rec."id";
      END IF;
    EXCEPTION WHEN OTHERS THEN
      -- Leave untouched if not valid UTF-8 bytes
      NULL;
    END;
  END LOOP;
END $$;
