-- Settings Phase 3 — Stage 3/6: Notification channels & templates (100% Additive)
-- Safe defaults preserve current behavior until explicitly configured:
--   inAppEnabled = true, emailEnabled = false, smtpPort = 587, smtpSecure = false.
--   All 6 templates default to inAppEnabled = true, emailEnabled = false.

-- 1. Singleton notification_channel_settings table
CREATE TABLE IF NOT EXISTS "notification_channel_settings" (
  "id" TEXT NOT NULL DEFAULT 'default',
  "inAppEnabled" BOOLEAN NOT NULL DEFAULT true,
  "emailEnabled" BOOLEAN NOT NULL DEFAULT false,
  "smtpHost" VARCHAR(180),
  "smtpPort" INTEGER NOT NULL DEFAULT 587,
  "smtpSecure" BOOLEAN NOT NULL DEFAULT false,
  "smtpUser" VARCHAR(180),
  "smtpPasswordEnc" TEXT,
  "fromName" VARCHAR(120),
  "fromEmail" VARCHAR(180),
  "replyToEmail" VARCHAR(180),
  "lastTestedAt" TIMESTAMP(3),
  "lastTestSuccess" BOOLEAN,
  "lastTestMessage" VARCHAR(300),
  "updatedById" TEXT,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

  CONSTRAINT "notification_channel_settings_pkey" PRIMARY KEY ("id")
);

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1
    FROM pg_constraint
    WHERE conname = 'notification_channel_settings_updatedById_fkey'
  ) THEN
    ALTER TABLE "notification_channel_settings"
      ADD CONSTRAINT "notification_channel_settings_updatedById_fkey"
      FOREIGN KEY ("updatedById") REFERENCES "users"("id")
      ON DELETE SET NULL ON UPDATE CASCADE;
  END IF;
END $$;

-- Idempotent default singleton row
INSERT INTO "notification_channel_settings" ("id", "updatedAt")
VALUES ('default', CURRENT_TIMESTAMP)
ON CONFLICT ("id") DO NOTHING;

-- 2. Event-scoped notification_templates table
CREATE TABLE IF NOT EXISTS "notification_templates" (
  "id" TEXT NOT NULL,
  "eventKey" VARCHAR(64) NOT NULL,
  "category" VARCHAR(32) NOT NULL,
  "name" VARCHAR(120) NOT NULL,
  "description" VARCHAR(250) NOT NULL,
  "inAppEnabled" BOOLEAN NOT NULL DEFAULT true,
  "emailEnabled" BOOLEAN NOT NULL DEFAULT false,
  "titleTemplate" VARCHAR(250) NOT NULL,
  "bodyTemplate" TEXT NOT NULL,
  "defaultTitleTemplate" VARCHAR(250) NOT NULL,
  "defaultBodyTemplate" TEXT NOT NULL,
  "availableVariables" TEXT[] NOT NULL DEFAULT ARRAY[]::TEXT[],
  "sortOrder" INTEGER NOT NULL DEFAULT 0,
  "updatedById" TEXT,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

  CONSTRAINT "notification_templates_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX IF NOT EXISTS "notification_templates_eventKey_key"
  ON "notification_templates"("eventKey");

CREATE INDEX IF NOT EXISTS "notification_templates_sortOrder_idx"
  ON "notification_templates"("sortOrder");

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1
    FROM pg_constraint
    WHERE conname = 'notification_templates_updatedById_fkey'
  ) THEN
    ALTER TABLE "notification_templates"
      ADD CONSTRAINT "notification_templates_updatedById_fkey"
      FOREIGN KEY ("updatedById") REFERENCES "users"("id")
      ON DELETE SET NULL ON UPDATE CASCADE;
  END IF;
END $$;

-- 3. Idempotent seed for 6 standard event templates (never overwrites admin edits)
INSERT INTO "notification_templates" (
  "id",
  "eventKey",
  "category",
  "name",
  "description",
  "inAppEnabled",
  "emailEnabled",
  "titleTemplate",
  "bodyTemplate",
  "defaultTitleTemplate",
  "defaultBodyTemplate",
  "availableVariables",
  "sortOrder",
  "updatedAt"
)
VALUES
  (
    'ntpl_approval_decision',
    'APPROVAL_DECISION',
    'APPROVALS',
    'Kết quả duyệt đơn',
    'Thông báo cho nhân viên khi đơn nghỉ phép hoặc đơn xin duyệt công được phê duyệt hoặc từ chối.',
    true,
    false,
    'Đơn {{requestType}} ngày {{date}} {{decisionLabel}}',
    'Xin chào {{employeeName}}, đơn {{requestType}} cho ngày {{date}} của bạn đã {{decisionLabel}}.',
    'Đơn {{requestType}} ngày {{date}} {{decisionLabel}}',
    'Xin chào {{employeeName}}, đơn {{requestType}} cho ngày {{date}} của bạn đã {{decisionLabel}}.',
    ARRAY['employeeName', 'requestType', 'decisionLabel', 'date']::TEXT[],
    0,
    CURRENT_TIMESTAMP
  ),
  (
    'ntpl_work_roster_published',
    'WORK_ROSTER_PUBLISHED',
    'ATTENDANCE',
    'Lịch làm việc & ca làm',
    'Thông báo khi lịch làm việc tháng mới được phát hành hoặc ca làm được cập nhật.',
    true,
    false,
    'Lịch làm việc tháng {{month}} đã cập nhật',
    'Xin chào {{employeeName}}, lịch làm việc tháng {{month}} tại {{branchName}} đã được cập nhật. Vui lòng kiểm tra ca làm của bạn.',
    'Lịch làm việc tháng {{month}} đã cập nhật',
    'Xin chào {{employeeName}}, lịch làm việc tháng {{month}} tại {{branchName}} đã được cập nhật. Vui lòng kiểm tra ca làm của bạn.',
    ARRAY['employeeName', 'month', 'branchName']::TEXT[],
    1,
    CURRENT_TIMESTAMP
  ),
  (
    'ntpl_reward_penalty_approved',
    'REWARD_PENALTY_APPROVED',
    'PAYROLL',
    'Phiếu thưởng phạt',
    'Thông báo khi phiếu thưởng hoặc phiếu phạt có hiệu lực và ghi nhận vào kỳ lương.',
    true,
    false,
    'Phiếu thưởng phạt tháng {{month}}: {{title}}',
    'Xin chào {{employeeName}}, phiếu "{{title}}" với giá trị {{amount}} cho kỳ tháng {{month}} đã có hiệu lực.',
    'Phiếu thưởng phạt tháng {{month}}: {{title}}',
    'Xin chào {{employeeName}}, phiếu "{{title}}" với giá trị {{amount}} cho kỳ tháng {{month}} đã có hiệu lực.',
    ARRAY['employeeName', 'title', 'amount', 'month']::TEXT[],
    2,
    CURRENT_TIMESTAMP
  ),
  (
    'ntpl_payslip_published',
    'PAYSLIP_PUBLISHED',
    'PAYROLL',
    'Phiếu lương kỳ mới',
    'Thông báo gửi xác nhận phiếu lương hoặc ghi nhận thanh toán phiếu lương cho nhân viên.',
    true,
    false,
    'Phiếu lương tháng {{month}} đã sẵn sàng',
    'Xin chào {{employeeName}}, phiếu lương tháng {{month}} (thực nhận {{netPay}}) đã được phát hành. Vui lòng kiểm tra và xác nhận trong vòng {{confirmDays}} ngày.',
    'Phiếu lương tháng {{month}} đã sẵn sàng',
    'Xin chào {{employeeName}}, phiếu lương tháng {{month}} (thực nhận {{netPay}}) đã được phát hành. Vui lòng kiểm tra và xác nhận trong vòng {{confirmDays}} ngày.',
    ARRAY['employeeName', 'month', 'netPay', 'confirmDays']::TEXT[],
    3,
    CURRENT_TIMESTAMP
  ),
  (
    'ntpl_cutoff_reminder',
    'CUTOFF_REMINDER',
    'SYSTEM',
    'Nhắc hạn chốt kỳ',
    'Nhắc trước hạn hoặc cảnh báo quá hạn chốt bảng công và bảng lương hàng tháng.',
    true,
    false,
    'Nhắc hạn {{kindLabel}} tháng {{targetMonth}}',
    'Kỳ {{kindLabel}} tháng {{targetMonth}} có hạn chốt {{cutoffDate}}. Vui lòng kiểm tra và hoàn tất chốt kỳ đúng hạn.',
    'Nhắc hạn {{kindLabel}} tháng {{targetMonth}}',
    'Kỳ {{kindLabel}} tháng {{targetMonth}} có hạn chốt {{cutoffDate}}. Vui lòng kiểm tra và hoàn tất chốt kỳ đúng hạn.',
    ARRAY['kindLabel', 'targetMonth', 'cutoffDate']::TEXT[],
    4,
    CURRENT_TIMESTAMP
  ),
  (
    'ntpl_account_password_reset',
    'ACCOUNT_PASSWORD_RESET',
    'SECURITY',
    'Bảo mật tài khoản',
    'Thông báo khi mật khẩu tài khoản được đặt lại hoặc có thay đổi bảo mật quan trọng.',
    true,
    false,
    'Thông báo bảo mật tài khoản tại {{companyName}}',
    'Xin chào {{employeeName}}, mật khẩu tài khoản của bạn tại {{companyName}} đã được cập nhật lúc {{changedAt}}. Nếu bạn không thực hiện thao tác này, vui lòng liên hệ quản trị viên ngay.',
    'Thông báo bảo mật tài khoản tại {{companyName}}',
    'Xin chào {{employeeName}}, mật khẩu tài khoản của bạn tại {{companyName}} đã được cập nhật lúc {{changedAt}}. Nếu bạn không thực hiện thao tác này, vui lòng liên hệ quản trị viên ngay.',
    ARRAY['employeeName', 'companyName', 'changedAt']::TEXT[],
    5,
    CURRENT_TIMESTAMP
  )
ON CONFLICT ("eventKey") DO NOTHING;
