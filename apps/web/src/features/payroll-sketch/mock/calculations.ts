import { PAYSLIP_EDITABLE_FIELD_LABELS } from "@nexus/shared";
import {
  sumAdvanceLines,
  sumReasonAmountLines,
} from "@/features/payroll/payslip-line-items-draft";
import { vnTodayIso } from "@/lib/vn-time";
import type { MockPayslip } from "./types";

export function vnCurrentMonth(date = new Date()): string {
  return vnTodayIso(date).slice(0, 7);
}

export function shiftMonth(month: string, delta: number): string {
  const [y, m] = month.split("-").map(Number);
  if (!y || !m) return vnCurrentMonth();
  const d = new Date(Date.UTC(y, m - 1 + delta, 1));
  return `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, "0")}`;
}

export function getDaysInMonth(month: string): number {
  const [y, m] = month.split("-").map(Number);
  if (!y || !m) return 30;
  return new Date(Date.UTC(y, m, 0)).getUTCDate();
}

export function formatMonthLabel(month: string): string {
  const [y, m] = month.split("-");
  if (!y || !m) return month;
  return `Tháng ${Number(m)}/${y}`;
}

export function shortMonthCode(month: string): string {
  const [y, m] = month.split("-");
  if (!y || !m) return "2612";
  return `${y.slice(-2)}${m.padStart(2, "0")}`;
}

export function roundToThousand(value: number): number {
  return Math.round(value / 1000) * 1000;
}

export function recalculatePayslip(p: MockPayslip): MockPayslip {
  const standardWorkUnits = p.standardWorkUnits || getDaysInMonth(p.payrollMonth);

  const segments = p.segments.map((seg) => {
    const segBase = Math.round(
      seg.hourlyRate * seg.hoursPerWorkUnit * standardWorkUnits,
    );
    const totalBase =
      segBase + seg.seniorityAllowance + seg.responsibilityAllowance;
    const rateFactor = seg.isProbation ? seg.probationRate / 100 : 1;
    const amount = Math.round(
      (totalBase / standardWorkUnits) * seg.workUnits * rateFactor,
    );
    return {
      ...seg,
      totalBaseSalary: totalBase,
      amount,
    };
  });

  const latestSegment = segments[segments.length - 1];
  const hourlyRate = latestSegment?.hourlyRate ?? p.hourlyRate;
  const hoursPerWorkUnit = latestSegment?.hoursPerWorkUnit ?? p.hoursPerWorkUnit;
  const baseSalary = Math.round(
    hourlyRate * hoursPerWorkUnit * standardWorkUnits,
  );
  const seniorityAllowance =
    latestSegment?.seniorityAllowance ?? p.seniorityAllowance;
  const responsibilityAllowance =
    latestSegment?.responsibilityAllowance ?? p.responsibilityAllowance;
  const totalBaseSalary =
    baseSalary + seniorityAllowance + responsibilityAllowance;

  const probationPay = segments
    .filter((s) => s.isProbation)
    .reduce((sum, s) => sum + s.amount, 0);
  const officialPay = segments
    .filter((s) => !s.isProbation)
    .reduce((sum, s) => sum + s.amount, 0);
  const salaryByWorkUnits = segments.reduce((sum, s) => sum + s.amount, 0);

  const salesBonus = Math.round((p.salesRevenue * p.salesBonusRate) / 100);
  const spaBonus = Math.round((p.spaRevenue * p.spaBonusRate) / 100);

  const otherBonus = p.otherBonusItems
    ? sumReasonAmountLines(p.otherBonusItems)
    : p.otherBonus;
  const otherDeduction = p.otherDeductionItems
    ? sumReasonAmountLines(p.otherDeductionItems)
    : p.otherDeduction;
  const advanceDeduction = p.advanceItems
    ? sumAdvanceLines(p.advanceItems)
    : p.advanceDeduction;

  const totalBonus =
    p.attendanceBonus +
    p.pointBonus +
    salesBonus +
    spaBonus +
    p.hotelBonus +
    otherBonus;

  const grossTotal = roundToThousand(salaryByWorkUnits + totalBonus);

  const socialInsuranceDeduction = p.socialInsuranceApplies
    ? Math.round((p.socialInsuranceSalary * p.socialInsuranceRate) / 100)
    : 0;

  const previousDebtDeduction =
    p.previousDebt < 0 ? Math.abs(p.previousDebt) : 0;
  const previousCreditCarryover = p.previousDebt > 0 ? p.previousDebt : 0;

  const totalDeductions =
    p.latePenalty +
    p.missingPunchPenalty +
    p.workPenalty +
    p.workCompensationPenalty +
    socialInsuranceDeduction +
    otherDeduction +
    advanceDeduction +
    previousDebtDeduction;

  const netPay = grossTotal - totalDeductions + previousCreditCarryover;

  return {
    ...p,
    standardWorkUnits,
    hourlyRate,
    hoursPerWorkUnit,
    baseSalary,
    seniorityAllowance,
    responsibilityAllowance,
    totalBaseSalary,
    segments,
    probationPay,
    officialPay,
    salaryByWorkUnits,
    salesBonus,
    spaBonus,
    otherBonus,
    totalBonus,
    grossTotal,
    socialInsuranceDeduction,
    otherDeduction,
    advanceDeduction,
    netPay,
  };
}

function escapeCsvCell(value: string | number): string {
  const str = String(value ?? "");
  if (/[",\n\r]/.test(str)) {
    return `"${str.replace(/"/g, '""')}"`;
  }
  return str;
}

export const PAYSLIP_STATUS_LABEL: Record<MockPayslip["status"], string> = {
  DRAFT: "Dự tính",
  PENDING_CONFIRM: "Chờ xác nhận",
  PAID: "Đã trả",
};

export function exportMockPayslipsCsv(
  payslips: MockPayslip[],
  month: string,
): void {
  const headers = [
    "ID lương",
    "Mã NV",
    "Họ tên",
    "Loại",
    "Giờ",
    "Công tiêu chuẩn",
    "Công thực tế",
    "Tổng giờ",
    "Công thử việc",
    "Lương CB (1)",
    "Thâm niên (2)",
    "Trách nhiệm (3)",
    "Lương (1)+(2)+(3)",
    "Tổng Lương/Công",
    "Chuyên cần",
    "Thưởng điểm",
    "Doanh số",
    "Tỷ lệ Thưởng DS (%)",
    "Thưởng DS",
    "Tỷ lệ SPA (%)",
    "Thưởng SPA",
    "Thưởng Hotel",
    "Thưởng khác",
    "Tổng Thưởng",
    "Tổng Lương+Thưởng",
    "Phút đi muộn",
    "Phạt đi muộn",
    "Quên chấm công",
    "Phạt công việc",
    "Đền công việc",
    "Trừ BHXH",
    "Phạt khác",
    "Trừ tạm ứng",
    PAYSLIP_EDITABLE_FIELD_LABELS.previousDebt,
    "Thực nhận",
    "Lịch sử",
    "Ghi chú",
    "Chi nhánh",
    "Trạng thái",
  ];

  const rows = payslips.map((p) => {
    const latestHistory = p.history[p.history.length - 1];
    return [
      p.idLabel,
      p.employeeNo,
      p.fullName,
      p.employmentKind === "FULL_TIME" ? "Full-time" : "Part-time",
      p.hoursPerWorkUnit,
      p.standardWorkUnits,
      p.actualWorkUnits,
      p.totalHours,
      p.probationWorkUnits,
      p.baseSalary,
      p.seniorityAllowance,
      p.responsibilityAllowance,
      p.totalBaseSalary,
      p.salaryByWorkUnits,
      p.attendanceBonus,
      p.pointBonus,
      p.salesRevenue,
      p.salesBonusRate,
      p.salesBonus,
      p.spaBonusRate,
      p.spaBonus,
      p.hotelBonus,
      p.otherBonus,
      p.totalBonus,
      p.grossTotal,
      p.lateMinutes,
      p.latePenalty,
      p.missingPunchPenalty,
      p.workPenalty,
      p.workCompensationPenalty,
      p.socialInsuranceDeduction,
      p.otherDeduction,
      p.advanceDeduction,
      p.previousDebt,
      p.netPay,
      latestHistory ? `${latestHistory.label} (${latestHistory.actorName})` : "",
      p.note,
      p.branchName,
      PAYSLIP_STATUS_LABEL[p.status],
    ];
  });

  const csv = [headers, ...rows]
    .map((line) => line.map(escapeCsvCell).join(","))
    .join("\r\n");

  const blob = new Blob([`\uFEFF${csv}`], { type: "text/csv;charset=utf-8;" });
  const url = URL.createObjectURL(blob);
  const link = document.createElement("a");
  link.href = url;
  link.download = `bang-luong-phac-thao-${month}.csv`;
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
  URL.revokeObjectURL(url);
}
