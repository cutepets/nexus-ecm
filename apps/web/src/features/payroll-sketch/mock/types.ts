import type {
  PayslipAdvanceLine,
  PayslipReasonAmountLine,
} from "@/features/payroll/payslip-line-items-draft";

export type PayslipStatus = "DRAFT" | "PENDING_CONFIRM" | "PAID";

export type FieldSource = "AUTO" | "MANUAL" | "API";

export type EmploymentKind = "FULL_TIME" | "PART_TIME";

export type ManualEditableField =
  | "attendanceBonus"
  | "pointBonus"
  | "salesRevenue"
  | "spaRevenue"
  | "hotelBonus"
  | "otherBonus"
  | "otherDeduction"
  | "advanceDeduction"
  | "previousDebt"
  | "note";

export interface SalarySegment {
  id: string;
  fromDate: string;
  toDate: string;
  workDays: number;
  workUnits: number;
  hourlyRate: number;
  hoursPerWorkUnit: number;
  seniorityAllowance: number;
  responsibilityAllowance: number;
  /** Lương (1)+(2)+(3) ứng với mức của đoạn này */
  totalBaseSalary: number;
  isProbation: boolean;
  /** 80 hoặc 100 */
  probationRate: number;
  amount: number;
}

export interface RewardPenaltyLine {
  id: string;
  code: string;
  category:
    | "POINT_BONUS"
    | "OTHER_BONUS"
    | "WORK_PENALTY"
    | "WORK_COMPENSATION"
    | "OTHER_DEDUCTION";
  categoryLabel: string;
  isBonus: boolean;
  amount: number;
  occurredDate: string;
  reason: string;
  href: string;
}

export interface AttendanceBonusDetail {
  achieved: boolean;
  actualValue: number;
  targetValue: number;
  unit: "ngày" | "giờ";
  weekendRulePassed: boolean;
  reason: string;
  autoAmount: number;
}

export interface PayslipHistoryEntry {
  id: string;
  kind: PayslipStatus | "EDIT";
  label: string;
  actorName: string;
  at: string;
  paidAmount?: number;
  reason?: string;
}

export interface MockPayslip {
  id: string;
  idLabel: string;
  payrollMonth: string; // YYYY-MM
  employeeId: string;
  employeeNo: string;
  fullName: string;
  employmentKind: EmploymentKind;
  branchName: string;
  departmentName?: string;
  positionTitle?: string;
  status: PayslipStatus;

  // Giờ & công
  hoursPerWorkUnit: number;
  standardWorkUnits: number;
  actualWorkUnits: number;
  totalHours: number;
  probationWorkUnits: number;
  probationDays: number;
  officialWorkUnits: number;
  officialDays: number;
  probationRate: number;
  probationPay: number;
  officialPay: number;

  // Mức lương mới nhất trong tháng
  hourlyRate: number;
  baseSalary: number; // (1)
  seniorityAllowance: number; // (2)
  responsibilityAllowance: number; // (3)
  totalBaseSalary: number; // (1)+(2)+(3)
  salaryByWorkUnits: number; // Tổng Lương/Công

  // Các đoạn mức lương
  segments: SalarySegment[];

  // Thưởng
  attendanceBonus: number;
  attendanceDetail: AttendanceBonusDetail;
  pointBonus: number;
  salesRevenue: number;
  salesBonusRate: number;
  salesBonus: number;
  spaRevenue: number;
  spaBonusRate: number;
  spaBonus: number;
  hotelBonus: number;
  otherBonus: number;
  otherBonusItems?: PayslipReasonAmountLine[];
  totalBonus: number;
  grossTotal: number; // Tổng Lương+Thưởng (làm tròn nghìn)

  // Phạt & khấu trừ
  lateMinutes: number;
  latePenalty: number;
  missingPunchPenalty: number;
  workPenalty: number;
  workCompensationPenalty: number;
  socialInsuranceApplies: boolean;
  socialInsuranceSalary: number;
  socialInsuranceRate: number;
  socialInsuranceDeduction: number;
  otherDeduction: number;
  otherDeductionItems?: PayslipReasonAmountLine[];
  advanceDeduction: number;
  advanceItems?: PayslipAdvanceLine[];
  previousDebt: number;
  periodStatus?: "OPEN" | "LOCKED";

  // Kết quả
  netPay: number; // Cho phép âm -> ghi nợ sang tháng sau
  paidAmount?: number;

  // Thưởng phạt GĐ2 đã duyệt
  rewardPenalties: RewardPenaltyLine[];

  // Nguồn từng trường & lý do sửa tay
  fieldSources: Partial<Record<string, FieldSource>>;
  manualReasons: Partial<Record<ManualEditableField, string>>;

  // Lịch sử & ghi chú
  history: PayslipHistoryEntry[];
  note: string;
  calculatedAt: string;
}
