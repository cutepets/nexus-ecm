import {
  AlertOctagon,
  Award,
  Building2,
  CalendarCheck,
  CalendarDays,
  CalendarOff,
  Clock,
  DatabaseBackup,
  HardDrive,
  History,
  KeyRound,
  Mail,
  MapPin,
  MonitorSmartphone,
  Network,
  Plug,
  Receipt,
  ScanFace,
  ShieldAlert,
  ShieldCheck,
  SlidersHorizontal,
  UserCog,
  Wallet,
  Bug,
  type LucideIcon,
} from 'lucide-react';
import {
  ARCHIVE_PERMISSIONS,
  ATTENDANCE_POLICY_PERMISSIONS,
  AUDIT_PERMISSIONS,
  BRANCH_PERMISSIONS,
  COMPANY_PERMISSIONS,
  INTEGRATION_PERMISSIONS,
  PAYROLL_ADJUSTMENT_PERMISSIONS,
  PAYROLL_PERMISSIONS,
  RBAC_PERMISSIONS,
  SECURITY_PERMISSIONS,
  STORAGE_PERMISSIONS,
  type AuthUser,
} from '@nexus/shared';
import {
  canReadDepartmentsSection,
  canReadRewardPenaltyReasons,
  canUpdateDepartmentsSection,
  hasPermissionKey,
  hasScopeAll,
  isAdminUser,
} from './permissions';

export type SettingsGroupId = 'organization' | 'attendance' | 'payroll' | 'security' | 'system';

export type SettingsSectionId =
  | 'company'
  | 'holidays'
  | 'branches'
  | 'departments'
  | 'positions'
  | 'leave-types'
  | 'schedules'
  | 'attendance-verify'
  | 'attendance-rules'
  | 'timesheet-cutoff'
  | 'payroll-params'
  | 'social-insurance'
  | 'attendance-penalties'
  | 'reward-penalty-reasons'
  | 'payroll-cutoff'
  | 'roles'
  | 'ip-security'
  | 'sessions'
  | 'password-policy'
  | 'notification-channels'
  | 'integration'
  | 'storage'
  | 'backup-maintenance'
  | 'audit-log'
  | 'error-log';

export interface SettingsGroupDef {
  id: SettingsGroupId;
  label: string;
}

export interface SettingsItemDef {
  id: SettingsSectionId;
  groupId: SettingsGroupId;
  label: string;
  description: string;
  icon: LucideIcon;
  keywords: string[];
  comingSoon?: boolean;
  wideLayout?: boolean;
  canRead: (user: AuthUser | null | undefined) => boolean;
  canUpdate: (user: AuthUser | null | undefined) => boolean;
}

export const SETTINGS_GROUPS: SettingsGroupDef[] = [
  { id: 'organization', label: 'Tổ chức' },
  { id: 'attendance', label: 'Chấm công' },
  { id: 'payroll', label: 'Lương thưởng' },
  { id: 'security', label: 'Bảo mật' },
  { id: 'system', label: 'Hệ thống' },
];

export const SETTINGS_ITEMS: SettingsItemDef[] = [
  // 1. CHUNG
  {
    id: 'company',
    groupId: 'organization',
    label: 'Công ty',
    description: 'Cập nhật tên, logo, thông tin pháp lý, múi giờ và hiển thị trên phiếu lương.',
    icon: Building2,
    keywords: [
      'công ty',
      'logo',
      'thương hiệu',
      'ngôn ngữ',
      'tiền tệ',
      'ảnh chia sẻ',
      'ngày bắt đầu tuần',
      'locale',
      'currency',
      'mst',
      'ma so thue',
      'mã số thuế',
      'dia chi',
      'địa chỉ',
      'sdt',
      'dien thoai',
      'điện thoại',
      'email',
      'mui gio',
      'múi giờ',
      'timezone',
      'chan phieu',
      'chân phiếu',
      'phiếu lương',
    ],
    canRead: (user) => hasScopeAll(user, COMPANY_PERMISSIONS.READ),
    canUpdate: (user) => hasScopeAll(user, COMPANY_PERMISSIONS.UPDATE),
  },
  {
    id: 'holidays',
    groupId: 'organization',
    label: 'Ngày nghỉ lễ',
    description:
      'Quản lý lịch nghỉ lễ theo năm, hệ số thưởng (%) và ngày làm việc chuẩn trong tuần.',
    icon: CalendarDays,
    keywords: [
      'ngày nghỉ lễ',
      'lịch lễ',
      'hệ số thưởng',
      'thưởng lễ',
      'tết',
      'quốc khánh',
      'cuối tuần',
      'lịch chuẩn',
    ],
    canRead: (user) =>
      hasScopeAll(user, COMPANY_PERMISSIONS.READ) ||
      hasScopeAll(user, ATTENDANCE_POLICY_PERMISSIONS.READ),
    canUpdate: (user) =>
      hasScopeAll(user, COMPANY_PERMISSIONS.UPDATE) ||
      hasScopeAll(user, ATTENDANCE_POLICY_PERMISSIONS.UPDATE),
  },

  // 2. NHÂN SỰ
  {
    id: 'branches',
    groupId: 'organization',
    label: 'Chi nhánh',
    description: 'Thiết lập danh sách chi nhánh, tọa độ GPS và bán kính chấm công.',
    icon: MapPin,
    keywords: ['chi nhánh', 'cửa hàng', 'tọa độ', 'gps', 'vĩ độ', 'kinh độ', 'bán kính', 'tổ chức'],
    canRead: (user) => hasPermissionKey(user, BRANCH_PERMISSIONS.READ),
    canUpdate: (user) =>
      hasScopeAll(user, BRANCH_PERMISSIONS.CREATE) ||
      hasScopeAll(user, BRANCH_PERMISSIONS.UPDATE) ||
      (isAdminUser(user) && hasScopeAll(user, BRANCH_PERMISSIONS.DELETE)),
  },
  {
    id: 'departments',
    groupId: 'organization',
    label: 'Phòng ban',
    description: 'Quản lý danh mục phòng ban và chức vụ áp dụng cho hồ sơ nhân viên.',
    icon: Network,
    keywords: ['phòng ban', 'bộ phận', 'cơ cấu', 'nhân sự', 'tổ chức'],
    canRead: (user) => canReadDepartmentsSection(user),
    canUpdate: (user) => canUpdateDepartmentsSection(user),
  },
  {
    id: 'positions',
    groupId: 'organization',
    label: 'Chức vụ',
    description: 'Quản lý danh mục chức vụ áp dụng cho hồ sơ nhân viên.',
    icon: Network,
    keywords: ['chức vụ', 'chuc vu', 'cấp bậc', 'vị trí', 'nhân sự', 'tổ chức'],
    canRead: (user) => canReadDepartmentsSection(user),
    canUpdate: (user) => canUpdateDepartmentsSection(user),
  },
  {
    id: 'leave-types',
    groupId: 'organization',
    label: 'Loại nghỉ phép',
    description:
      'Cấu hình danh mục loại nghỉ phép, định mức phép năm, yêu cầu chứng từ và số ngày thử việc mặc định.',
    icon: CalendarOff,
    keywords: [
      'loại nghỉ phép',
      'loai nghi phep',
      'nghỉ phép',
      'nghi phep',
      'loại phép',
      'loai phep',
      'phép năm',
      'phep nam',
      'định mức',
      'dinh muc',
      'nghỉ ốm',
      'nghi om',
      'chứng từ',
      'chung tu',
      'hưởng lương',
      'huong luong',
      'không lương',
      'khong luong',
      'thử việc',
      'thu viec',
      'probation',
    ],
    canRead: (user) =>
      hasScopeAll(user, COMPANY_PERMISSIONS.READ) ||
      hasScopeAll(user, 'leave:read') ||
      hasScopeAll(user, 'employee:read') ||
      hasScopeAll(user, COMPANY_PERMISSIONS.UPDATE) ||
      hasScopeAll(user, 'employee:manage:update') ||
      hasScopeAll(user, 'leave:approve') ||
      hasScopeAll(user, PAYROLL_PERMISSIONS.UPDATE),
    canUpdate: (user) =>
      hasScopeAll(user, COMPANY_PERMISSIONS.UPDATE) ||
      hasScopeAll(user, 'employee:manage:update') ||
      hasScopeAll(user, 'leave:approve') ||
      hasScopeAll(user, PAYROLL_PERMISSIONS.UPDATE),
  },

  // 3. CHẤM CÔNG
  {
    id: 'schedules',
    groupId: 'attendance',
    label: 'Ca làm',
    description: 'Tạo, chỉnh sửa và sắp xếp thứ tự các ca làm một hoặc hai khung giờ.',
    icon: Clock,
    keywords: ['ca làm', 'khung giờ', 'ca sáng', 'ca chiều', 'ca gãy', 'xếp ca', 'giờ làm'],
    canRead: (user) => hasPermissionKey(user, ATTENDANCE_POLICY_PERMISSIONS.READ),
    canUpdate: (user) =>
      hasScopeAll(user, ATTENDANCE_POLICY_PERMISSIONS.CREATE) ||
      hasScopeAll(user, ATTENDANCE_POLICY_PERMISSIONS.UPDATE) ||
      hasScopeAll(user, ATTENDANCE_POLICY_PERMISSIONS.DELETE),
  },
  {
    id: 'attendance-verify',
    groupId: 'attendance',
    label: 'Xác thực',
    description: 'Cấu hình nhận diện khuôn mặt, chống gian lận, độ nhạy rung tay và làm đẹp ảnh.',
    icon: ScanFace,
    keywords: [
      'xác thực',
      'khuôn mặt',
      'face',
      'liveness',
      'chống gian lận',
      'rung tay',
      'camera',
      'trùng khuôn mặt',
      'làm đẹp ảnh',
    ],
    canRead: (user) => hasScopeAll(user, ATTENDANCE_POLICY_PERMISSIONS.READ),
    canUpdate: (user) => hasScopeAll(user, ATTENDANCE_POLICY_PERMISSIONS.UPDATE),
  },
  {
    id: 'attendance-rules',
    groupId: 'attendance',
    label: 'Quy tắc công',
    description:
      'Quy đổi công, ân hạn đi muộn/về sớm, làm tròn giờ công cho Full-time & Part-time và sinh lịch tự động.',
    icon: SlidersHorizontal,
    keywords: [
      'quy tắc công',
      'ân hạn',
      'đi muộn',
      'về sớm',
      'làm tròn giờ công',
      'sinh lịch',
      'tăng ca',
      'ot',
      'ngưỡng tăng ca',
      'quy đổi công',
      'full-time',
      'part-time',
    ],
    canRead: (user) => hasScopeAll(user, ATTENDANCE_POLICY_PERMISSIONS.READ),
    canUpdate: (user) => hasScopeAll(user, ATTENDANCE_POLICY_PERMISSIONS.UPDATE),
  },
  {
    id: 'timesheet-cutoff',
    groupId: 'attendance',
    label: 'Chốt công',
    description:
      'Cài đặt ngày hạn chốt công, nhắc hạn, ngưỡng sự cố chấm công và hạn gửi đơn chỉnh công quá khứ.',
    icon: CalendarCheck,
    keywords: [
      'chốt công',
      'chot cong',
      'kỳ công',
      'ky cong',
      'bảng công',
      'hạn chốt',
      'han chot',
      'nhắc trước hạn',
      'nhac truoc han',
      'nhắc hạn',
      'nhac han',
      'quá hạn',
      'qua han',
      'tháng kế tiếp',
      'cùng tháng',
      'sự cố',
      'su co',
      'ngưỡng',
      'nguong',
      'chỉnh công',
      'chinh cong',
      'quá khứ',
      'qua khu',
      'đơn bù công',
      'don bu cong',
    ],
    canRead: (user) =>
      hasScopeAll(user, ATTENDANCE_POLICY_PERMISSIONS.READ) ||
      hasScopeAll(user, PAYROLL_PERMISSIONS.READ),
    canUpdate: (user) =>
      hasScopeAll(user, ATTENDANCE_POLICY_PERMISSIONS.UPDATE) ||
      hasScopeAll(user, PAYROLL_PERMISSIONS.UPDATE),
  },

  // 4. LƯƠNG THƯỞNG
  {
    id: 'payroll-params',
    groupId: 'payroll',
    label: 'Tham số lương',
    description:
      'Thiết lập giờ công chuẩn, làm tròn lương, hệ số tăng ca, thử việc và thưởng chuyên cần.',
    icon: Wallet,
    keywords: [
      'tham số lương',
      'lương',
      'hệ số tăng ca',
      'hệ số ot',
      'he so ot',
      'tăng ca',
      'ot',
      'ngày thường',
      'cuối tuần',
      'ngày lễ',
      'thử việc',
      'thu viec',
      'chuyên cần',
      'chuyen can',
      'làm tròn lương',
      'lam tron luong',
      'ứng lương',
      'ung luong',
      'hạn mức ứng',
      'han muc ung',
      'full-time',
      'part-time',
    ],
    canRead: (user) => hasScopeAll(user, PAYROLL_PERMISSIONS.READ),
    canUpdate: (user) => hasScopeAll(user, PAYROLL_PERMISSIONS.UPDATE),
  },
  {
    id: 'social-insurance',
    groupId: 'payroll',
    label: 'BHXH',
    description:
      'Thiết lập tỷ lệ đóng bảo hiểm xã hội, cơ sở tính và điều kiện áp dụng cho Full-time & Part-time.',
    icon: ShieldCheck,
    keywords: [
      'bhxh',
      'bảo hiểm',
      'bảo hiểm xã hội',
      'tỷ lệ đóng',
      'lương bhxh',
      'doanh nghiệp',
      'doanh nghiep',
      'thử việc',
      'thu viec',
      'cơ sở tính',
      'co so tinh',
      'mức đóng cố định',
      'ngưỡng giờ',
      'full-time',
      'part-time',
    ],
    canRead: (user) => hasScopeAll(user, PAYROLL_PERMISSIONS.READ),
    canUpdate: (user) => hasScopeAll(user, PAYROLL_PERMISSIONS.UPDATE),
  },
  {
    id: 'attendance-penalties',
    groupId: 'payroll',
    label: 'Phạt chấm công',
    description: 'Quy định mức phạt đi muộn, về sớm, trần phạt mỗi ca và miễn phạt quên chấm công.',
    icon: AlertOctagon,
    keywords: [
      'phạt chấm công',
      'phạt muộn',
      'đi muộn',
      'về sớm',
      've som',
      'phạt về sớm',
      'quên chấm công',
      'quen cham',
      'trần phạt',
      'tran phat',
      'miễn phạt',
      'mien phat',
      'mức phạt',
      'khấu trừ',
      'full-time',
      'part-time',
    ],
    canRead: (user) =>
      hasScopeAll(user, PAYROLL_PERMISSIONS.READ) ||
      hasScopeAll(user, ATTENDANCE_POLICY_PERMISSIONS.READ),
    canUpdate: (user) =>
      hasScopeAll(user, PAYROLL_PERMISSIONS.UPDATE) ||
      hasScopeAll(user, ATTENDANCE_POLICY_PERMISSIONS.UPDATE),
  },
  {
    id: 'reward-penalty-reasons',
    groupId: 'payroll',
    label: 'Lý do mẫu',
    description: 'Quản lý danh mục lý do thưởng phạt dùng sẵn khi lập phiếu.',
    icon: Award,
    keywords: [
      'lý do mẫu',
      'thưởng phạt',
      'thưởng',
      'phạt',
      'điểm thưởng',
      'bồi thường',
      'khấu trừ',
    ],
    canRead: (user) => canReadRewardPenaltyReasons(user),
    canUpdate: (user) => hasScopeAll(user, PAYROLL_ADJUSTMENT_PERMISSIONS.UPDATE),
  },
  {
    id: 'payroll-cutoff',
    groupId: 'payroll',
    label: 'Chốt lương',
    description:
      'Cài đặt hạn chốt bảng lương, thời hạn nhân viên xác nhận và hiển thị chân phiếu lương.',
    icon: Receipt,
    keywords: [
      'chốt lương',
      'chot luong',
      'bảng lương',
      'bang luong',
      'phiếu lương',
      'phieu luong',
      'hạn chốt',
      'han chot',
      'nhắc trước hạn',
      'nhac truoc han',
      'nhắc hạn',
      'nhac han',
      'quá hạn',
      'qua han',
      'xác nhận lương',
      'xác nhận phiếu',
      'xac nhan phieu',
      'tự xác nhận',
      'tu xac nhan',
      'nhắc xác nhận',
      'nhac xac nhan',
      'mst',
      'mã số thuế',
      'chân phiếu',
      'chan phieu',
    ],
    canRead: (user) => hasScopeAll(user, PAYROLL_PERMISSIONS.READ),
    canUpdate: (user) => hasScopeAll(user, PAYROLL_PERMISSIONS.UPDATE),
  },

  // 5. BẢO MẬT
  {
    id: 'roles',
    groupId: 'security',
    label: 'Vai trò',
    description: 'Quản lý vai trò, phạm vi quyền truy cập và quy tắc tự gán theo bộ phận.',
    icon: UserCog,
    wideLayout: true,
    keywords: ['vai trò', 'phân quyền', 'rbac', 'quyền', 'phạm vi', 'admin', 'quản lý', 'tự gán'],
    canRead: (user) => hasScopeAll(user, RBAC_PERMISSIONS.READ),
    canUpdate: (user) =>
      isAdminUser(user) &&
      (hasScopeAll(user, RBAC_PERMISSIONS.CREATE) ||
        hasScopeAll(user, RBAC_PERMISSIONS.UPDATE) ||
        hasScopeAll(user, RBAC_PERMISSIONS.DELETE)),
  },
  {
    id: 'ip-security',
    groupId: 'security',
    label: 'Bảo mật IP',
    description:
      'Quản lý danh sách trắng IP, chế độ nghiêm ngặt, ngưỡng chặn đăng nhập sai và trạng thái GeoIP.',
    icon: ShieldAlert,
    keywords: [
      'bảo mật ip',
      'ip',
      'cidr',
      'whitelist',
      'danh sách trắng',
      'chặn ip',
      'nghiêm ngặt',
      'đăng nhập sai',
      'dang nhap sai',
      'số lần sai',
      'so lan sai',
      'brute force',
      'geoip',
      'quốc gia',
      'quoc gia',
    ],
    canRead: (user) => hasScopeAll(user, SECURITY_PERMISSIONS.READ),
    canUpdate: (user) => hasScopeAll(user, SECURITY_PERMISSIONS.UPDATE),
  },
  {
    id: 'sessions',
    groupId: 'security',
    label: 'Phiên đăng nhập',
    description:
      'Thiết lập thời hạn phiên đăng nhập, tự đăng xuất, giới hạn thiết bị và quản lý phiên đang hoạt động.',
    icon: MonitorSmartphone,
    keywords: [
      'phiên đăng nhập',
      'phien dang nhap',
      'session',
      'token',
      'access token',
      'refresh token',
      'thiết bị',
      'thiet bi',
      'giới hạn thiết bị',
      'tự đăng xuất',
      'tu dang xuat',
      'không thao tác',
      'khong thao tac',
      'idle',
      'đăng xuất',
      'thu hồi',
      'thu hoi',
      'online',
    ],
    canRead: (user) => hasScopeAll(user, SECURITY_PERMISSIONS.READ),
    canUpdate: (user) => hasScopeAll(user, SECURITY_PERMISSIONS.UPDATE),
  },
  {
    id: 'password-policy',
    groupId: 'security',
    label: 'Mật khẩu',
    description:
      'Quy định độ dài, độ phức tạp, hạn đổi mật khẩu định kỳ và bắt buộc đổi khi khởi tạo.',
    icon: KeyRound,
    keywords: [
      'mật khẩu',
      'mat khau',
      'password',
      'độ dài',
      'do dai',
      'độ mạnh',
      'do manh',
      'chữ hoa',
      'chu hoa',
      'chữ thường',
      'chu thuong',
      'chữ số',
      'chu so',
      'ký tự đặc biệt',
      'ky tu dac biet',
      'đổi mật khẩu',
      'doi mat khau',
      'định kỳ',
      'dinh ky',
      'hết hạn',
      'het han',
      'lần đầu',
      'đặt lại',
    ],
    canRead: (user) => hasScopeAll(user, SECURITY_PERMISSIONS.READ),
    canUpdate: (user) => hasScopeAll(user, SECURITY_PERMISSIONS.UPDATE),
  },

  // 6. THÔNG BÁO
  {
    id: 'notification-channels',
    groupId: 'system',
    label: 'Kênh & mẫu',
    description:
      'Cấu hình kênh gửi thông báo hệ thống, máy chủ Email SMTP và mẫu nội dung theo sự kiện.',
    icon: Mail,
    keywords: [
      'thông báo',
      'thong bao',
      'kênh',
      'kenh',
      'mẫu thông báo',
      'mau thong bao',
      'mẫu',
      'mau',
      'email',
      'smtp',
      'mail',
      'gửi thử',
      'gui thu',
      'xem trước',
      'xem truoc',
      'âm thanh',
      'am thanh',
      'sự kiện',
      'su kien',
      'ssl',
      'tls',
      'starttls',
    ],
    canRead: (user) => hasScopeAll(user, COMPANY_PERMISSIONS.READ),
    canUpdate: (user) => hasScopeAll(user, COMPANY_PERMISSIONS.UPDATE),
  },

  // 7. HỆ THỐNG
  {
    id: 'integration',
    groupId: 'system',
    label: 'Tích hợp',
    description:
      'Cấu hình API tích hợp POS, tên miền Web tin cậy (CORS), API Keys, Webhooks và trường KPI linh động.',
    icon: Plug,
    keywords: [
      'tích hợp',
      'tich hop',
      'pos',
      'kpi',
      'api',
      'api key',
      'khóa api',
      'khoa api',
      'webhook',
      'replay',
      'gửi lại',
      'gui lai',
      'cors',
      'origin',
      'tên miền',
      'ten mien',
      'domain',
    ],
    canRead: (user) => hasScopeAll(user, INTEGRATION_PERMISSIONS.READ),
    canUpdate: (user) => hasScopeAll(user, INTEGRATION_PERMISSIONS.UPDATE),
  },
  {
    id: 'storage',
    groupId: 'system',
    label: 'Lưu trữ',
    description:
      'Chọn nơi lưu trữ, theo dõi dung lượng, kết nối Google Drive và thời hạn giữ ảnh audit.',
    icon: HardDrive,
    keywords: [
      'lưu trữ',
      'minio',
      'google drive',
      'drive',
      'oauth',
      'dung lượng',
      'tệp mồ côi',
      'ảnh audit',
      'lưu ảnh',
    ],
    canRead: (user) => hasScopeAll(user, STORAGE_PERMISSIONS.READ),
    canUpdate: (user) => hasScopeAll(user, STORAGE_PERMISSIONS.UPDATE),
  },
  {
    id: 'backup-maintenance',
    groupId: 'system',
    label: 'Sao lưu',
    description:
      'Xem tổng quan sao lưu, xuất hoặc khôi phục cấu hình hệ thống (JSON) và xóa dữ liệu theo khoảng ngày.',
    icon: DatabaseBackup,
    keywords: [
      'sao lưu',
      'sao luu',
      'backup',
      'xuất cấu hình',
      'xuat cau hinh',
      'nhập cấu hình',
      'nhap cau hinh',
      'khôi phục',
      'khoi phuc',
      'restore',
      'json',
      'bảo trì',
      'bao tri',
      'vùng nguy hiểm',
      'vung nguy hiem',
      'xóa hàng loạt',
      'xoa hang loat',
    ],
    canRead: (user) => isAdminUser(user) && hasScopeAll(user, ARCHIVE_PERMISSIONS.UPDATE),
    canUpdate: (user) => isAdminUser(user) && hasScopeAll(user, ARCHIVE_PERMISSIONS.UPDATE),
  },
  {
    id: 'audit-log',
    groupId: 'system',
    label: 'Lịch sử',
    description: 'Tra cứu nhật ký thay đổi cấu hình và xem chi tiết trước sau từng thao tác.',
    icon: History,
    wideLayout: true,
    keywords: ['lịch sử', 'nhật ký', 'audit', 'kiểm toán', 'diff', 'trước sau', 'thao tác'],
    canRead: (user) => hasScopeAll(user, AUDIT_PERMISSIONS.READ),
    canUpdate: () => false,
  },
  {
    id: 'error-log',
    groupId: 'system',
    label: 'Log lỗi',
    description: 'Lỗi web, API, job nền gộp theo nhóm; sao chép cho AI và đánh dấu đã xử lý.',
    icon: Bug,
    wideLayout: true,
    keywords: ['log lỗi', 'log', 'lỗi', 'sự cố', 'error', 'bug', 'sao chép cho ai'],
    canRead: (user) => isAdminUser(user),
    canUpdate: (user) => isAdminUser(user),
  },
];

export type SettingsEntryId =
  | 'company'
  | 'organization'
  | 'time-off'
  | 'schedules'
  | 'attendance-verify'
  | 'attendance-rules'
  | 'timesheet-cutoff'
  | 'payroll-params'
  | 'attendance-penalties'
  | 'reward-penalty-reasons'
  | 'payroll-cutoff'
  | 'roles'
  | 'access'
  | 'notification-channels'
  | 'integration'
  | 'storage-backup'
  | 'audit-log'
  | 'error-log';

/** Mục trên menu trái; mục gộp có nhiều tab con (mỗi tab = một mục lá). */
export interface SettingsEntryDef {
  id: SettingsEntryId;
  groupId: SettingsGroupId;
  label: string;
  icon: LucideIcon;
  tabs: { id: SettingsSectionId; label: string }[];
}

export const SETTINGS_ENTRIES: SettingsEntryDef[] = [
  {
    id: 'company',
    groupId: 'organization',
    label: 'Công ty',
    icon: Building2,
    tabs: [{ id: 'company', label: 'Công ty' }],
  },
  {
    id: 'organization',
    groupId: 'organization',
    label: 'Chi nhánh & phòng ban',
    icon: MapPin,
    tabs: [
      { id: 'branches', label: 'Chi nhánh' },
      { id: 'departments', label: 'Phòng ban' },
      { id: 'positions', label: 'Chức vụ' },
    ],
  },
  {
    id: 'time-off',
    groupId: 'organization',
    label: 'Ngày lễ & nghỉ phép',
    icon: CalendarDays,
    tabs: [
      { id: 'holidays', label: 'Ngày lễ' },
      { id: 'leave-types', label: 'Loại nghỉ phép' },
    ],
  },
  {
    id: 'schedules',
    groupId: 'attendance',
    label: 'Ca làm',
    icon: Clock,
    tabs: [{ id: 'schedules', label: 'Ca làm' }],
  },
  {
    id: 'attendance-verify',
    groupId: 'attendance',
    label: 'Xác thực',
    icon: ScanFace,
    tabs: [{ id: 'attendance-verify', label: 'Xác thực' }],
  },
  {
    id: 'attendance-rules',
    groupId: 'attendance',
    label: 'Quy tắc công',
    icon: SlidersHorizontal,
    tabs: [{ id: 'attendance-rules', label: 'Quy tắc công' }],
  },
  {
    id: 'timesheet-cutoff',
    groupId: 'attendance',
    label: 'Chốt công',
    icon: CalendarCheck,
    tabs: [{ id: 'timesheet-cutoff', label: 'Chốt công' }],
  },
  {
    id: 'payroll-params',
    groupId: 'payroll',
    label: 'Tham số lương',
    icon: Wallet,
    tabs: [
      { id: 'payroll-params', label: 'Tham số' },
      { id: 'social-insurance', label: 'BHXH' },
    ],
  },
  {
    id: 'attendance-penalties',
    groupId: 'payroll',
    label: 'Phạt chấm công',
    icon: AlertOctagon,
    tabs: [{ id: 'attendance-penalties', label: 'Phạt chấm công' }],
  },
  {
    id: 'reward-penalty-reasons',
    groupId: 'payroll',
    label: 'Lý do mẫu',
    icon: Award,
    tabs: [{ id: 'reward-penalty-reasons', label: 'Lý do mẫu' }],
  },
  {
    id: 'payroll-cutoff',
    groupId: 'payroll',
    label: 'Chốt lương',
    icon: Receipt,
    tabs: [{ id: 'payroll-cutoff', label: 'Chốt lương' }],
  },
  {
    id: 'roles',
    groupId: 'security',
    label: 'Vai trò',
    icon: UserCog,
    tabs: [{ id: 'roles', label: 'Vai trò' }],
  },
  {
    id: 'access',
    groupId: 'security',
    label: 'Truy cập',
    icon: ShieldAlert,
    tabs: [
      { id: 'ip-security', label: 'IP' },
      { id: 'sessions', label: 'Phiên' },
      { id: 'password-policy', label: 'Mật khẩu' },
    ],
  },
  {
    id: 'notification-channels',
    groupId: 'system',
    label: 'Thông báo',
    icon: Mail,
    tabs: [{ id: 'notification-channels', label: 'Thông báo' }],
  },
  {
    id: 'integration',
    groupId: 'system',
    label: 'Tích hợp',
    icon: Plug,
    tabs: [{ id: 'integration', label: 'Tích hợp' }],
  },
  {
    id: 'storage-backup',
    groupId: 'system',
    label: 'Lưu trữ & sao lưu',
    icon: HardDrive,
    tabs: [
      { id: 'storage', label: 'Lưu trữ' },
      { id: 'backup-maintenance', label: 'Sao lưu' },
    ],
  },
  {
    id: 'audit-log',
    groupId: 'system',
    label: 'Lịch sử',
    icon: History,
    tabs: [{ id: 'audit-log', label: 'Lịch sử' }],
  },
  {
    id: 'error-log',
    groupId: 'system',
    label: 'Log lỗi',
    icon: Bug,
    tabs: [{ id: 'error-log', label: 'Log lỗi' }],
  },
];

export interface SettingsTarget {
  entryId: SettingsEntryId;
  tab: SettingsSectionId | null;
}

/** Alias URL cũ (?section=) → mục mới + tab con. */
export const SECTION_ALIASES: Record<string, SettingsTarget> = {
  company: { entryId: 'company', tab: null },
  organization: { entryId: 'organization', tab: null },
  branches: { entryId: 'organization', tab: 'branches' },
  departments: { entryId: 'organization', tab: 'departments' },
  positions: { entryId: 'organization', tab: 'positions' },
  'time-off': { entryId: 'time-off', tab: null },
  holidays: { entryId: 'time-off', tab: 'holidays' },
  'leave-types': { entryId: 'time-off', tab: 'leave-types' },
  attendance: { entryId: 'attendance-verify', tab: null },
  schedules: { entryId: 'schedules', tab: null },
  'attendance-verify': { entryId: 'attendance-verify', tab: null },
  'attendance-rules': { entryId: 'attendance-rules', tab: null },
  'timesheet-cutoff': { entryId: 'timesheet-cutoff', tab: null },
  payroll: { entryId: 'payroll-params', tab: 'payroll-params' },
  'payroll-params': { entryId: 'payroll-params', tab: 'payroll-params' },
  'social-insurance': { entryId: 'payroll-params', tab: 'social-insurance' },
  bhxh: { entryId: 'payroll-params', tab: 'social-insurance' },
  'attendance-penalties': { entryId: 'attendance-penalties', tab: null },
  penalties: { entryId: 'attendance-penalties', tab: null },
  'reward-penalty': { entryId: 'reward-penalty-reasons', tab: null },
  'reward-penalty-reasons': { entryId: 'reward-penalty-reasons', tab: null },
  'payroll-cutoff': { entryId: 'payroll-cutoff', tab: null },
  roles: { entryId: 'roles', tab: null },
  access: { entryId: 'access', tab: null },
  security: { entryId: 'access', tab: 'ip-security' },
  'ip-security': { entryId: 'access', tab: 'ip-security' },
  sessions: { entryId: 'access', tab: 'sessions' },
  'password-policy': { entryId: 'access', tab: 'password-policy' },
  notifications: { entryId: 'notification-channels', tab: null },
  'notification-sound': { entryId: 'notification-channels', tab: null },
  'notification-channels': { entryId: 'notification-channels', tab: null },
  integration: { entryId: 'integration', tab: null },
  'storage-backup': { entryId: 'storage-backup', tab: null },
  storage: { entryId: 'storage-backup', tab: 'storage' },
  'backup-maintenance': { entryId: 'storage-backup', tab: 'backup-maintenance' },
  history: { entryId: 'audit-log', tab: null },
  'audit-log': { entryId: 'audit-log', tab: null },
  'error-log': { entryId: 'error-log', tab: null },
};

export function resolveSettingsSection(raw: string | null | undefined): SettingsTarget | null {
  if (!raw) return null;
  const key = raw.trim().toLowerCase();
  return SECTION_ALIASES[key] ?? null;
}

export function normalizeViText(value: string): string {
  return value
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/đ/g, 'd')
    .replace(/Đ/g, 'D')
    .toLowerCase()
    .trim();
}

export function getVisibleSettingsItems(user: AuthUser | null | undefined): SettingsItemDef[] {
  return SETTINGS_ITEMS.filter((item) => item.canRead(user));
}

export function getSettingsItemById(id: SettingsSectionId): SettingsItemDef {
  return SETTINGS_ITEMS.find((item) => item.id === id) ?? SETTINGS_ITEMS[0];
}

export function getSettingsEntryById(id: SettingsEntryId): SettingsEntryDef {
  return SETTINGS_ENTRIES.find((entry) => entry.id === id) ?? SETTINGS_ENTRIES[0];
}

export interface VisibleSettingsEntry extends SettingsEntryDef {
  /** Tab con người dùng được xem (theo canRead của mục lá). */
  visibleTabs: { id: SettingsSectionId; label: string }[];
  readOnly: boolean;
}

export function getVisibleSettingsEntries(
  user: AuthUser | null | undefined,
): VisibleSettingsEntry[] {
  return SETTINGS_ENTRIES.flatMap((entry) => {
    const leaves = entry.tabs.map((tab) => ({ tab, meta: getSettingsItemById(tab.id) }));
    const visible = leaves.filter(({ meta }) => meta.canRead(user));
    if (visible.length === 0) return [];
    return [
      {
        ...entry,
        visibleTabs: visible.map(({ tab }) => tab),
        readOnly: visible.every(({ meta }) => !meta.comingSoon && !meta.canUpdate(user)),
      },
    ];
  });
}

export function filterSettingsEntries(
  entries: VisibleSettingsEntry[],
  query: string,
): VisibleSettingsEntry[] {
  const normalizedQuery = normalizeViText(query);
  if (!normalizedQuery) return entries;

  const groupLabelById = new Map(SETTINGS_GROUPS.map((group) => [group.id, group.label]));

  return entries.filter((entry) => {
    const leafText = entry.visibleTabs.flatMap((tab) => {
      const meta = getSettingsItemById(tab.id);
      return [tab.label, meta.label, meta.description, ...meta.keywords];
    });
    const haystack = normalizeViText(
      [entry.label, groupLabelById.get(entry.groupId) ?? '', ...leafText].join(' '),
    );
    return haystack.includes(normalizedQuery);
  });
}
