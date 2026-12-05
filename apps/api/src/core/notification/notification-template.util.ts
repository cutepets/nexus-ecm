import type {
  NotificationEventKey,
  NotificationTemplateCategory,
} from '../../modules/settings/dto/notification-channels.dto';

export const COMMON_TEMPLATE_VARIABLES = ['companyName'] as const;

export interface DefaultNotificationTemplateSeed {
  eventKey: NotificationEventKey;
  category: NotificationTemplateCategory;
  name: string;
  description: string;
  titleTemplate: string;
  bodyTemplate: string;
  availableVariables: string[];
  sortOrder: number;
}

export const DEFAULT_NOTIFICATION_TEMPLATES: readonly DefaultNotificationTemplateSeed[] = [
  {
    eventKey: 'APPROVAL_DECISION',
    category: 'APPROVALS',
    name: 'Kết quả duyệt đơn',
    description:
      'Thông báo cho nhân viên khi đơn nghỉ phép hoặc đơn xin duyệt công được phê duyệt hoặc từ chối.',
    titleTemplate: 'Đơn {{requestType}} ngày {{date}} {{decisionLabel}}',
    bodyTemplate:
      'Xin chào {{employeeName}}, đơn {{requestType}} cho ngày {{date}} của bạn đã {{decisionLabel}}.',
    availableVariables: ['employeeName', 'requestType', 'decisionLabel', 'date'],
    sortOrder: 0,
  },
  {
    eventKey: 'WORK_ROSTER_PUBLISHED',
    category: 'ATTENDANCE',
    name: 'Lịch làm việc & ca làm',
    description:
      'Thông báo khi lịch làm việc tháng mới được phát hành hoặc ca làm được cập nhật.',
    titleTemplate: 'Lịch làm việc tháng {{month}} đã cập nhật',
    bodyTemplate:
      'Xin chào {{employeeName}}, lịch làm việc tháng {{month}} tại {{branchName}} đã được cập nhật. Vui lòng kiểm tra ca làm của bạn.',
    availableVariables: ['employeeName', 'month', 'branchName'],
    sortOrder: 1,
  },
  {
    eventKey: 'REWARD_PENALTY_APPROVED',
    category: 'PAYROLL',
    name: 'Phiếu thưởng phạt',
    description:
      'Thông báo khi phiếu thưởng hoặc phiếu phạt có hiệu lực và ghi nhận vào kỳ lương.',
    titleTemplate: 'Phiếu thưởng phạt tháng {{month}}: {{title}}',
    bodyTemplate:
      'Xin chào {{employeeName}}, phiếu "{{title}}" với giá trị {{amount}} cho kỳ tháng {{month}} đã có hiệu lực.',
    availableVariables: ['employeeName', 'title', 'amount', 'month'],
    sortOrder: 2,
  },
  {
    eventKey: 'PAYSLIP_PUBLISHED',
    category: 'PAYROLL',
    name: 'Phiếu lương kỳ mới',
    description:
      'Thông báo gửi xác nhận phiếu lương hoặc ghi nhận thanh toán phiếu lương cho nhân viên.',
    titleTemplate: 'Phiếu lương tháng {{month}} đã sẵn sàng',
    bodyTemplate:
      'Xin chào {{employeeName}}, phiếu lương tháng {{month}} (thực nhận {{netPay}}) đã được phát hành. Vui lòng kiểm tra và xác nhận trong vòng {{confirmDays}} ngày.',
    availableVariables: ['employeeName', 'month', 'netPay', 'confirmDays'],
    sortOrder: 3,
  },
  {
    eventKey: 'CUTOFF_REMINDER',
    category: 'SYSTEM',
    name: 'Nhắc hạn chốt kỳ',
    description:
      'Nhắc trước hạn hoặc cảnh báo quá hạn chốt bảng công và bảng lương hàng tháng.',
    titleTemplate: 'Nhắc hạn {{kindLabel}} tháng {{targetMonth}}',
    bodyTemplate:
      'Kỳ {{kindLabel}} tháng {{targetMonth}} có hạn chốt {{cutoffDate}}. Vui lòng kiểm tra và hoàn tất chốt kỳ đúng hạn.',
    availableVariables: ['kindLabel', 'targetMonth', 'cutoffDate'],
    sortOrder: 4,
  },
  {
    eventKey: 'ACCOUNT_PASSWORD_RESET',
    category: 'SECURITY',
    name: 'Bảo mật tài khoản',
    description:
      'Thông báo khi mật khẩu tài khoản được đặt lại hoặc có thay đổi bảo mật quan trọng.',
    titleTemplate: 'Thông báo bảo mật tài khoản tại {{companyName}}',
    bodyTemplate:
      'Xin chào {{employeeName}}, mật khẩu tài khoản của bạn tại {{companyName}} đã được cập nhật lúc {{changedAt}}. Nếu bạn không thực hiện thao tác này, vui lòng liên hệ quản trị viên ngay.',
    availableVariables: ['employeeName', 'companyName', 'changedAt'],
    sortOrder: 5,
  },
];

export const DEFAULT_TEMPLATE_SAMPLE_VARIABLES: Record<string, string> = {
  employeeName: 'Nguyễn Văn An',
  requestType: 'Nghỉ phép năm',
  decisionLabel: 'đã được phê duyệt',
  date: '15/12/2026',
  month: '12/2026',
  branchName: 'Chi nhánh Trung tâm',
  title: 'Đạt mốc KPI doanh số tháng',
  amount: '500.000 đ',
  netPay: '12.500.000 đ',
  confirmDays: '3',
  kindLabel: 'chốt công',
  targetMonth: '11/2026',
  cutoffDate: '02/12/2026',
  changedAt: '05/12/2026 14:30',
  companyName: 'Nexus ECM',
};

const PLACEHOLDER_REGEX = /\{\{([^}]+)\}\}/g;

export function extractTemplatePlaceholders(text: string): string[] {
  const found: string[] = [];
  const seen = new Set<string>();
  const matcher = new RegExp(PLACEHOLDER_REGEX.source, 'g');
  let match: RegExpExecArray | null;
  while ((match = matcher.exec(text)) !== null) {
    const token = match[1].trim();
    if (!seen.has(token)) {
      seen.add(token);
      found.push(token);
    }
  }
  return found;
}

export function findInvalidTemplateVariables(
  texts: string[],
  allowedVariables: readonly string[],
): string[] {
  const allowed = new Set<string>([
    ...allowedVariables,
    ...COMMON_TEMPLATE_VARIABLES,
  ]);
  const invalid: string[] = [];
  const seen = new Set<string>();
  for (const text of texts) {
    for (const token of extractTemplatePlaceholders(text)) {
      if (!allowed.has(token) && !seen.has(token)) {
        seen.add(token);
        invalid.push(token);
      }
    }
  }
  return invalid;
}

export function renderNotificationTemplate(
  template: string,
  variables: Record<string, string | number | null | undefined>,
): { rendered: string; variablesUsed: string[] } {
  const used: string[] = [];
  const seen = new Set<string>();
  const rendered = template.replace(
    new RegExp(PLACEHOLDER_REGEX.source, 'g'),
    (_full, rawName: string) => {
      const name = rawName.trim();
      if (!seen.has(name)) {
        seen.add(name);
        used.push(name);
      }
      const value = variables[name];
      if (value === null || value === undefined) {
        return '';
      }
      return String(value);
    },
  );
  return { rendered, variablesUsed: used };
}
