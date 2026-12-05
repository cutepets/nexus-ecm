-- Payroll Phase 3 (Item 82): Signed previous period balance (`Nợ/Dư kỳ trước`).
-- Sign convention (employee perspective, aligned with netPay):
--   < 0 : Previous period debt (Nợ kỳ trước -> reduces current month netPay)
--   > 0 : Previous period unpaid/underpaid credit (Dư kỳ trước -> increases current month netPay)
--     0 : No carry-over
-- Legacy rows stored previous debt as a positive (> 0) magnitude; convert them to negative.

UPDATE "payslips"
SET "previousDebt" = -"previousDebt"
WHERE "previousDebt" > 0;

UPDATE "payslip_inputs"
SET "numericValue" = -"numericValue"
WHERE "fieldKey" = 'previousDebt'
  AND "numericValue" IS NOT NULL
  AND "numericValue" > 0;
