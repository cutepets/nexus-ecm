"use client";

import { useEffect, useMemo, useState } from "react";
import { createPortal } from "react-dom";
import { Printer, X } from "lucide-react";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogTitle,
} from "@/components/ui/dialog";
import { PAYSLIP_EDITABLE_FIELD_LABELS } from "@nexus/shared";
import {
  formatPayrollNumber,
  formatSignedVnd,
  formatVnd,
} from "@/features/payroll/api";
import { resolvePayslipLineItems } from "@/features/payroll/payslip-line-items-draft";
import { useCompanyBranding } from "@/features/settings/api";
import { COMPANY_TIMEZONE, formatVnDate } from "@/lib/vn-time";
import { cn } from "@/lib/utils";
import { PAYSLIP_STATUS_LABEL } from "./mock/calculations";
import type { MockPayslip } from "./mock/types";

export type PayrollPrintMode = "single" | "board" | "batch";

export interface PayrollPrintJob {
  mode: PayrollPrintMode;
  month: string;
  payslips: MockPayslip[];
  branchLabel?: string;
  filterSummary?: string;
  preparerName?: string;
}

function formatMonthMmYyyy(month: string): string {
  const [y, m] = month.split("-");
  if (!y || !m) return month;
  return `${m.padStart(2, "0")}/${y}`;
}

function formatVnPrintTimestamp(date: Date): string {
  const parts = new Intl.DateTimeFormat("en-GB", {
    timeZone: COMPANY_TIMEZONE,
    day: "2-digit",
    month: "2-digit",
    year: "numeric",
    hour: "2-digit",
    minute: "2-digit",
    hourCycle: "h23",
  }).formatToParts(date);
  const get = (type: Intl.DateTimeFormatPartTypes) =>
    parts.find((part) => part.type === type)?.value ?? "";
  return `${get("day")}/${get("month")}/${get("year")} ${get("hour")}:${get("minute")}`;
}

function computeTotalDeductions(p: MockPayslip): number {
  const previousDebtDeduction =
    p.previousDebt < 0 ? Math.abs(p.previousDebt) : 0;
  return (
    p.latePenalty +
    p.missingPunchPenalty +
    p.workPenalty +
    p.workCompensationPenalty +
    p.socialInsuranceDeduction +
    p.otherDeduction +
    p.advanceDeduction +
    previousDebtDeduction
  );
}

function computeDeductionsExcludingPreviousDebt(p: MockPayslip): number {
  return (
    p.latePenalty +
    p.missingPunchPenalty +
    p.workPenalty +
    p.workCompensationPenalty +
    p.socialInsuranceDeduction +
    p.otherDeduction +
    p.advanceDeduction
  );
}

interface PayslipPrintDocumentProps {
  payslip: MockPayslip;
  companyName: string;
  printedAtLabel: string;
  preparerName: string;
  pageIndex?: number;
  totalPages?: number;
}

export function PayslipPrintDocument({
  payslip,
  companyName,
  printedAtLabel,
  preparerName,
  pageIndex,
  totalPages,
}: PayslipPrintDocumentProps) {
  const resolvedLines = useMemo(
    () => resolvePayslipLineItems(payslip, { useLocalDraft: false }),
    [payslip],
  );
  const hasBothProbationAndOfficial =
    payslip.probationDays > 0 && payslip.officialDays > 0;
  const hasMultipleSegments = payslip.segments.length > 1;
  const totalDeductions = computeTotalDeductions(payslip);
  const isNegativeNet = payslip.netPay < 0;
  const departmentAndPosition = [payslip.departmentName, payslip.positionTitle]
    .filter(Boolean)
    .join(" / ");

  return (
    <article
      data-print-payslip-id={payslip.id}
      className="payroll-print-page mx-auto w-full max-w-[210mm] rounded-xl border border-slate-300 bg-white p-5 text-[11px] leading-[1.35] text-slate-900 shadow-sm print:max-w-none print:border-0 print:p-0 print:shadow-none"
    >
      {/* Tiêu đề công ty & tên phiếu */}
      <header className="flex items-start justify-between gap-4 border-b-2 border-slate-800 pb-2.5">
        <div className="min-w-0">
          <p className="text-[13px] font-bold uppercase tracking-wide text-slate-950">
            {companyName}
          </p>
          <p className="text-[11px] font-medium text-slate-700">
            {payslip.branchName}
          </p>
        </div>
        <div className="shrink-0 text-right text-[10px] text-slate-600">
          <p className="font-semibold tabular-nums text-slate-900">
            Mã phiếu: {payslip.idLabel}
          </p>
          <p>Trạng thái: {PAYSLIP_STATUS_LABEL[payslip.status]}</p>
          <p>Đơn vị tính: VND</p>
          {typeof pageIndex === "number" && typeof totalPages === "number" && totalPages > 1 ? (
            <p className="tabular-nums text-slate-500">
              Phiếu {pageIndex + 1}/{totalPages}
            </p>
          ) : null}
        </div>
      </header>

      <div className="my-2.5 text-center">
        <h1 className="text-[15px] font-bold uppercase tracking-wide text-slate-950">
          PHIẾU LƯƠNG THÁNG {formatMonthMmYyyy(payslip.payrollMonth)}
        </h1>
      </div>

      {/* Thông tin nhân viên */}
      <section className="mb-2.5 rounded-lg border border-slate-300 bg-slate-50/80 px-3 py-2">
        <div className="grid grid-cols-2 gap-x-6 gap-y-1 sm:grid-cols-4">
          <div>
            <span className="text-[10px] text-slate-500">Họ và tên</span>
            <p className="font-semibold text-slate-950">{payslip.fullName}</p>
          </div>
          <div>
            <span className="text-[10px] text-slate-500">Mã nhân viên</span>
            <p className="font-semibold tabular-nums text-slate-950">
              {payslip.employeeNo}
            </p>
          </div>
          <div>
            <span className="text-[10px] text-slate-500">Loại hình</span>
            <p className="font-semibold text-slate-950">
              {payslip.employmentKind === "FULL_TIME" ? "Full-time" : "Part-time"}
            </p>
          </div>
          <div>
            <span className="text-[10px] text-slate-500">Bộ phận / Chức danh</span>
            <p className="font-semibold text-slate-950">
              {departmentAndPosition || "—"}
            </p>
          </div>
        </div>
      </section>

      {/* 1. Công */}
      <section className="mb-2.5">
        <h2 className="mb-1 border-b border-slate-300 pb-0.5 text-[11px] font-bold uppercase tracking-wide text-slate-800">
          I. Công trong tháng
        </h2>
        <div className="grid grid-cols-5 gap-1.5 text-center">
          <div className="rounded border border-slate-200 px-1.5 py-1">
            <p className="text-[9.5px] text-slate-500">Tổng giờ</p>
            <p className="font-semibold tabular-nums text-slate-950">
              {formatPayrollNumber(payslip.totalHours)} giờ
            </p>
          </div>
          <div className="rounded border border-slate-200 px-1.5 py-1">
            <p className="text-[9.5px] text-slate-500">Giờ / công</p>
            <p className="font-semibold tabular-nums text-slate-950">
              {formatPayrollNumber(payslip.hoursPerWorkUnit)} giờ
            </p>
          </div>
          <div className="rounded border border-slate-200 px-1.5 py-1">
            <p className="text-[9.5px] text-slate-500">Công tiêu chuẩn</p>
            <p className="font-semibold tabular-nums text-slate-950">
              {formatPayrollNumber(payslip.standardWorkUnits)}
            </p>
          </div>
          <div className="rounded border border-slate-200 px-1.5 py-1">
            <p className="text-[9.5px] text-slate-500">Công thực tế</p>
            <p className="font-semibold tabular-nums text-slate-950">
              {formatPayrollNumber(payslip.actualWorkUnits)}
            </p>
          </div>
          <div className="rounded border border-slate-200 px-1.5 py-1">
            <p className="text-[9.5px] text-slate-500">Công thử việc</p>
            <p className="font-semibold tabular-nums text-slate-950">
              {payslip.probationWorkUnits > 0
                ? `${formatPayrollNumber(payslip.probationWorkUnits)} (${payslip.probationDays}n)`
                : "0"}
            </p>
          </div>
        </div>
      </section>

      {/* 2. Lương */}
      <section className="mb-2.5">
        <h2 className="mb-1 border-b border-slate-300 pb-0.5 text-[11px] font-bold uppercase tracking-wide text-slate-800">
          II. Lương theo công
        </h2>
        <table className="w-full border-collapse">
          <tbody>
            {hasBothProbationAndOfficial ? (
              <>
                <tr className="border-b border-slate-200 bg-amber-50/60">
                  <td className="py-1 pr-2 text-slate-800">
                    <span className="font-medium">
                      Lương thử việc ({payslip.probationRate}%)
                    </span>
                    <span className="ml-1.5 text-[10px] text-slate-600">
                      — Ngày thử việc: {payslip.probationDays} ngày (
                      {formatPayrollNumber(payslip.probationWorkUnits)} công)
                    </span>
                  </td>
                  <td className="whitespace-nowrap py-1 text-right font-semibold tabular-nums text-slate-950">
                    {formatVnd(payslip.probationPay)}
                  </td>
                </tr>
                <tr className="border-b border-slate-200 bg-emerald-50/50">
                  <td className="py-1 pr-2 text-slate-800">
                    <span className="font-medium">Lương CB (chính thức 100%)</span>
                    <span className="ml-1.5 text-[10px] text-slate-600">
                      — Ngày chính thức: {payslip.officialDays} ngày (
                      {formatPayrollNumber(payslip.officialWorkUnits)} công)
                    </span>
                  </td>
                  <td className="whitespace-nowrap py-1 text-right font-semibold tabular-nums text-slate-950">
                    {formatVnd(payslip.officialPay)}
                  </td>
                </tr>
              </>
            ) : (
              <tr className="border-b border-slate-200">
                <td className="py-1 pr-2 text-slate-700">
                  Lương CB (1) — Ngày chính thức: {payslip.officialDays} ngày (
                  {formatVnd(payslip.hourlyRate)}/giờ ×{" "}
                  {formatPayrollNumber(payslip.hoursPerWorkUnit)}g ×{" "}
                  {formatPayrollNumber(payslip.standardWorkUnits)} công)
                </td>
                <td className="whitespace-nowrap py-1 text-right font-medium tabular-nums text-slate-950">
                  {formatVnd(payslip.baseSalary)}
                </td>
              </tr>
            )}
            {hasBothProbationAndOfficial ? (
              <tr className="border-b border-slate-200">
                <td className="py-1 pr-2 text-slate-700">
                  Định mức Lương CB (1) ({formatVnd(payslip.hourlyRate)}/giờ ×{" "}
                  {formatPayrollNumber(payslip.hoursPerWorkUnit)}g ×{" "}
                  {formatPayrollNumber(payslip.standardWorkUnits)} công)
                </td>
                <td className="whitespace-nowrap py-1 text-right font-medium tabular-nums text-slate-950">
                  {formatVnd(payslip.baseSalary)}
                </td>
              </tr>
            ) : null}
            <tr className="border-b border-slate-200">
              <td className="py-1 pr-2 text-slate-700">Thâm niên (2)</td>
              <td className="whitespace-nowrap py-1 text-right font-medium tabular-nums text-slate-950">
                {formatVnd(payslip.seniorityAllowance)}
              </td>
            </tr>
            <tr className="border-b border-slate-200">
              <td className="py-1 pr-2 text-slate-700">Trách nhiệm (3)</td>
              <td className="whitespace-nowrap py-1 text-right font-medium tabular-nums text-slate-950">
                {formatVnd(payslip.responsibilityAllowance)}
              </td>
            </tr>
            <tr className="border-b border-slate-200">
              <td className="py-1 pr-2 text-slate-700">Mức lương (1)+(2)+(3)</td>
              <td className="whitespace-nowrap py-1 text-right font-medium tabular-nums text-slate-950">
                {formatVnd(payslip.totalBaseSalary)}
              </td>
            </tr>
            <tr className="bg-slate-100/90 font-semibold">
              <td className="px-1.5 py-1 text-slate-950">Tổng lương / công</td>
              <td className="whitespace-nowrap px-1.5 py-1 text-right font-bold tabular-nums text-slate-950">
                {formatVnd(payslip.salaryByWorkUnits)}
              </td>
            </tr>
          </tbody>
        </table>

        {hasMultipleSegments ? (
          <div className="mt-1.5">
            <p className="mb-1 text-[10px] font-semibold text-slate-700">
              Chi tiết các đoạn mức lương trong tháng:
            </p>
            <table className="w-full border-collapse border border-slate-300 text-[10px]">
              <thead>
                <tr className="bg-slate-100 text-slate-700">
                  <th className="border border-slate-300 px-1.5 py-1 text-left font-semibold">
                    Khoảng ngày
                  </th>
                  <th className="border border-slate-300 px-1.5 py-1 text-left font-semibold">
                    Loại / Tỷ lệ
                  </th>
                  <th className="border border-slate-300 px-1.5 py-1 text-right font-semibold">
                    Mức (1)+(2)+(3)
                  </th>
                  <th className="border border-slate-300 px-1.5 py-1 text-right font-semibold">
                    Số công
                  </th>
                  <th className="border border-slate-300 px-1.5 py-1 text-right font-semibold">
                    Thành tiền
                  </th>
                </tr>
              </thead>
              <tbody>
                {payslip.segments.map((seg) => (
                  <tr key={seg.id}>
                    <td className="border border-slate-300 px-1.5 py-0.5 tabular-nums">
                      {formatVnDate(seg.fromDate)} – {formatVnDate(seg.toDate)}
                    </td>
                    <td className="border border-slate-300 px-1.5 py-0.5">
                      {seg.isProbation
                        ? `Thử việc (${seg.probationRate}%)`
                        : "Chính thức (100%)"}
                    </td>
                    <td className="border border-slate-300 px-1.5 py-0.5 text-right tabular-nums">
                      {formatVnd(seg.totalBaseSalary)}
                    </td>
                    <td className="border border-slate-300 px-1.5 py-0.5 text-right tabular-nums">
                      {formatPayrollNumber(seg.workUnits)}
                    </td>
                    <td className="border border-slate-300 px-1.5 py-0.5 text-right font-semibold tabular-nums">
                      {formatVnd(seg.amount)}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        ) : null}
      </section>

      {/* 3. Thưởng & 4. Phạt / Khấu trừ xếp 2 cột gọn gàng để vừa đẹp 1 trang A4 dọc */}
      <div className="mb-2.5 grid grid-cols-1 gap-3 sm:grid-cols-2">
        <section>
          <h2 className="mb-1 border-b border-slate-300 pb-0.5 text-[11px] font-bold uppercase tracking-wide text-slate-800">
            III. Thưởng
          </h2>
          <table className="w-full border-collapse">
            <tbody>
              <tr className="border-b border-slate-200">
                <td className="py-1 pr-2 text-slate-700">
                  <span className="font-medium text-slate-900">Chuyên cần</span>{" "}
                  <span className="text-[10px] text-slate-600">
                    ({payslip.attendanceDetail.achieved ? "Đạt" : "Chưa đạt"}{" "}
                    {formatPayrollNumber(payslip.attendanceDetail.actualValue)}/
                    {formatPayrollNumber(payslip.attendanceDetail.targetValue)}{" "}
                    {payslip.attendanceDetail.unit})
                  </span>
                  <p className="text-[9.5px] text-slate-500">
                    {payslip.attendanceDetail.reason}
                  </p>
                </td>
                <td className="whitespace-nowrap py-1 text-right align-top font-medium tabular-nums text-emerald-800">
                  {formatVnd(payslip.attendanceBonus)}
                </td>
              </tr>
              <tr className="border-b border-slate-200">
                <td className="py-1 pr-2 text-slate-700">Thưởng điểm</td>
                <td className="whitespace-nowrap py-1 text-right font-medium tabular-nums text-emerald-800">
                  {formatVnd(payslip.pointBonus)}
                </td>
              </tr>
              <tr className="border-b border-slate-200">
                <td className="py-1 pr-2 text-slate-700">
                  Doanh số / Thưởng DS
                  <span className="block text-[9.5px] text-slate-500">
                    DS: {formatVnd(payslip.salesRevenue)} ×{" "}
                    {formatPayrollNumber(payslip.salesBonusRate)}%
                  </span>
                </td>
                <td className="whitespace-nowrap py-1 text-right align-top font-medium tabular-nums text-emerald-800">
                  {formatVnd(payslip.salesBonus)}
                </td>
              </tr>
              <tr className="border-b border-slate-200">
                <td className="py-1 pr-2 text-slate-700">
                  SPA / Thưởng SPA
                  <span className="block text-[9.5px] text-slate-500">
                    SPA: {formatVnd(payslip.spaRevenue)} ×{" "}
                    {formatPayrollNumber(payslip.spaBonusRate)}%
                  </span>
                </td>
                <td className="whitespace-nowrap py-1 text-right align-top font-medium tabular-nums text-emerald-800">
                  {formatVnd(payslip.spaBonus)}
                </td>
              </tr>
              <tr className="border-b border-slate-200">
                <td className="py-1 pr-2 text-slate-700">Thưởng Hotel</td>
                <td className="whitespace-nowrap py-1 text-right font-medium tabular-nums text-emerald-800">
                  {formatVnd(payslip.hotelBonus)}
                </td>
              </tr>
              <tr className="border-b border-slate-200">
                <td className="py-1 pr-2 text-slate-700">
                  <span className="font-medium text-slate-900">
                    {resolvedLines.otherBonusItems.length > 0
                      ? "Tổng thưởng khác"
                      : "Thưởng khác"}
                  </span>
                  {resolvedLines.otherBonusItems.length > 0 ? (
                    <ul className="mt-0.5 space-y-0.5 pl-2 text-[9.5px] text-slate-600">
                      {resolvedLines.otherBonusItems.map((item) => (
                        <li
                          key={item.id}
                          className="flex items-start justify-between gap-2"
                        >
                          <span className="min-w-0 flex-1">
                            • {item.reason || "Thưởng khác"}
                          </span>
                          <span className="shrink-0 tabular-nums text-emerald-700">
                            {formatVnd(item.amount)}
                          </span>
                        </li>
                      ))}
                    </ul>
                  ) : null}
                </td>
                <td className="whitespace-nowrap py-1 text-right align-top font-medium tabular-nums text-emerald-800">
                  {formatVnd(payslip.otherBonus)}
                </td>
              </tr>
              <tr className="bg-slate-100/90 font-semibold">
                <td className="px-1.5 py-1 text-slate-950">Tổng thưởng</td>
                <td className="whitespace-nowrap px-1.5 py-1 text-right font-bold tabular-nums text-emerald-800">
                  {formatVnd(payslip.totalBonus)}
                </td>
              </tr>
              <tr className="border-t border-slate-300 bg-slate-100 font-semibold">
                <td className="px-1.5 py-1 text-slate-950">
                  Tổng Lương + Thưởng (làm tròn nghìn)
                </td>
                <td className="whitespace-nowrap px-1.5 py-1 text-right font-bold tabular-nums text-slate-950">
                  {formatVnd(payslip.grossTotal)}
                </td>
              </tr>
            </tbody>
          </table>
        </section>

        <section>
          <h2 className="mb-1 border-b border-slate-300 pb-0.5 text-[11px] font-bold uppercase tracking-wide text-slate-800">
            IV. Phạt &amp; Khấu trừ
          </h2>
          <table className="w-full border-collapse">
            <tbody>
              <tr className="border-b border-slate-200">
                <td className="py-1 pr-2 text-slate-700">
                  Đi muộn ({payslip.lateMinutes} phút)
                </td>
                <td className="whitespace-nowrap py-1 text-right font-medium tabular-nums text-rose-700">
                  {formatVnd(payslip.latePenalty)}
                </td>
              </tr>
              <tr className="border-b border-slate-200">
                <td className="py-1 pr-2 text-slate-700">Quên chấm công</td>
                <td className="whitespace-nowrap py-1 text-right font-medium tabular-nums text-rose-700">
                  {formatVnd(payslip.missingPunchPenalty)}
                </td>
              </tr>
              <tr className="border-b border-slate-200">
                <td className="py-1 pr-2 text-slate-700">Phạt công việc</td>
                <td className="whitespace-nowrap py-1 text-right font-medium tabular-nums text-rose-700">
                  {formatVnd(payslip.workPenalty)}
                </td>
              </tr>
              <tr className="border-b border-slate-200">
                <td className="py-1 pr-2 text-slate-700">Đền công việc</td>
                <td className="whitespace-nowrap py-1 text-right font-medium tabular-nums text-rose-700">
                  {formatVnd(payslip.workCompensationPenalty)}
                </td>
              </tr>
              <tr className="border-b border-slate-200">
                <td className="py-1 pr-2 text-slate-700">
                  Trừ BHXH
                  <span className="block text-[9.5px] text-slate-500">
                    {payslip.socialInsuranceApplies
                      ? `${formatPayrollNumber(payslip.socialInsuranceRate)}% × ${formatVnd(payslip.socialInsuranceSalary)}`
                      : "Không đóng BHXH"}
                  </span>
                </td>
                <td className="whitespace-nowrap py-1 text-right align-top font-medium tabular-nums text-rose-700">
                  {formatVnd(payslip.socialInsuranceDeduction)}
                </td>
              </tr>
              <tr className="border-b border-slate-200">
                <td className="py-1 pr-2 text-slate-700">
                  <span className="font-medium text-slate-900">
                    {resolvedLines.otherDeductionItems.length > 0
                      ? "Tổng phạt khác"
                      : "Phạt khác"}
                  </span>
                  {resolvedLines.otherDeductionItems.length > 0 ? (
                    <ul className="mt-0.5 space-y-0.5 pl-2 text-[9.5px] text-slate-600">
                      {resolvedLines.otherDeductionItems.map((item) => (
                        <li
                          key={item.id}
                          className="flex items-start justify-between gap-2"
                        >
                          <span className="min-w-0 flex-1">
                            • {item.reason || "Phạt khác"}
                          </span>
                          <span className="shrink-0 tabular-nums text-rose-700">
                            {formatVnd(item.amount)}
                          </span>
                        </li>
                      ))}
                    </ul>
                  ) : null}
                </td>
                <td className="whitespace-nowrap py-1 text-right align-top font-medium tabular-nums text-rose-700">
                  {formatVnd(payslip.otherDeduction)}
                </td>
              </tr>
              <tr className="border-b border-slate-200">
                <td className="py-1 pr-2 text-slate-700">
                  <span className="font-medium text-slate-900">
                    {resolvedLines.advanceItems.length > 0
                      ? "Tổng tạm ứng"
                      : "Trừ tạm ứng"}
                  </span>
                  {resolvedLines.advanceItems.length > 0 ? (
                    <ul className="mt-0.5 space-y-0.5 pl-2 text-[9.5px] text-slate-600">
                      {resolvedLines.advanceItems.map((item) => (
                        <li
                          key={item.id}
                          className="flex items-start justify-between gap-2"
                        >
                          <span className="min-w-0 flex-1 tabular-nums">
                            •{" "}
                            {item.advanceDate
                              ? `Ngày ${formatVnDate(item.advanceDate)}`
                              : "Chưa rõ ngày"}
                          </span>
                          <span className="shrink-0 tabular-nums text-rose-700">
                            {formatVnd(item.amount)}
                          </span>
                        </li>
                      ))}
                    </ul>
                  ) : null}
                </td>
                <td className="whitespace-nowrap py-1 text-right align-top font-medium tabular-nums text-rose-700">
                  {formatVnd(payslip.advanceDeduction)}
                </td>
              </tr>
              <tr className="border-b border-slate-200">
                <td className="py-1 pr-2 text-slate-700">
                  {PAYSLIP_EDITABLE_FIELD_LABELS.previousDebt}
                  {payslip.previousDebt < 0 ? (
                    <span className="ml-1 text-[9.5px] text-rose-700">
                      (Nợ)
                    </span>
                  ) : payslip.previousDebt > 0 ? (
                    <span className="ml-1 text-[9.5px] text-emerald-700">
                      (Dư — cộng thực nhận)
                    </span>
                  ) : null}
                </td>
                <td
                  className={cn(
                    "whitespace-nowrap py-1 text-right font-medium tabular-nums",
                    payslip.previousDebt < 0
                      ? "text-rose-700"
                      : payslip.previousDebt > 0
                        ? "text-emerald-700"
                        : "text-slate-600",
                  )}
                >
                  {formatSignedVnd(payslip.previousDebt)}
                </td>
              </tr>
              <tr className="bg-slate-100/90 font-semibold">
                <td className="px-1.5 py-1 text-slate-950">
                  Tổng phạt &amp; khấu trừ
                </td>
                <td className="whitespace-nowrap px-1.5 py-1 text-right font-bold tabular-nums text-rose-800">
                  {formatVnd(totalDeductions)}
                </td>
              </tr>
            </tbody>
          </table>
        </section>
      </div>

      {/* 5. Các khoản thưởng phạt đã duyệt */}
      <section className="payroll-print-avoid-break mb-2.5">
        <h2 className="mb-1 border-b border-slate-300 pb-0.5 text-[11px] font-bold uppercase tracking-wide text-slate-800">
          V. Các khoản thưởng phạt đã duyệt ({payslip.rewardPenalties.length})
        </h2>
        {payslip.rewardPenalties.length ? (
          <table className="w-full border-collapse border border-slate-300 text-[10px]">
            <thead>
              <tr className="bg-slate-100 text-slate-700">
                <th className="border border-slate-300 px-1.5 py-1 text-left font-semibold">
                  Mã phiếu
                </th>
                <th className="border border-slate-300 px-1.5 py-1 text-left font-semibold">
                  Loại
                </th>
                <th className="border border-slate-300 px-1.5 py-1 text-left font-semibold">
                  Ngày
                </th>
                <th className="border border-slate-300 px-1.5 py-1 text-left font-semibold">
                  Nội dung / Lý do
                </th>
                <th className="border border-slate-300 px-1.5 py-1 text-right font-semibold">
                  Số tiền
                </th>
              </tr>
            </thead>
            <tbody>
              {payslip.rewardPenalties.map((item) => (
                <tr key={item.id}>
                  <td className="whitespace-nowrap border border-slate-300 px-1.5 py-0.5 font-medium tabular-nums">
                    {item.code}
                  </td>
                  <td className="whitespace-nowrap border border-slate-300 px-1.5 py-0.5">
                    {item.categoryLabel}
                  </td>
                  <td className="whitespace-nowrap border border-slate-300 px-1.5 py-0.5 tabular-nums">
                    {formatVnDate(item.occurredDate)}
                  </td>
                  <td className="border border-slate-300 px-1.5 py-0.5 text-slate-700">
                    {item.reason}
                  </td>
                  <td
                    className={cn(
                      "whitespace-nowrap border border-slate-300 px-1.5 py-0.5 text-right font-semibold tabular-nums",
                      item.isBonus ? "text-emerald-800" : "text-rose-700",
                    )}
                  >
                    {item.isBonus ? "+" : "-"}
                    {formatVnd(item.amount)}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        ) : (
          <p className="text-[10px] italic text-slate-500">
            Không có khoản thưởng phạt đã duyệt trong kỳ.
          </p>
        )}
      </section>

      {/* 6. Thực nhận */}
      <section
        className={cn(
          "payroll-print-avoid-break mb-3 rounded-lg border-2 px-3 py-2",
          isNegativeNet
            ? "border-red-500 bg-red-50"
            : "border-slate-900 bg-slate-50",
        )}
      >
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <span className="text-[12px] font-bold uppercase tracking-wide text-slate-950">
              THỰC NHẬN (VND)
            </span>
            {isNegativeNet ? (
              <p className="text-[10.5px] font-semibold text-red-700">
                Lưu ý: Thực nhận âm — ghi nợ sang tháng sau
              </p>
            ) : null}
          </div>
          <span
            className={cn(
              "text-[16px] font-extrabold tabular-nums",
              isNegativeNet ? "text-red-700" : "text-slate-950",
            )}
          >
            {formatVnd(payslip.netPay)}
          </span>
        </div>
        {payslip.status === "PAID" && payslip.paidAmount !== undefined ? (
          <p className="mt-1 text-[10px] text-slate-700">
            Số tiền đã thanh toán thực tế:{" "}
            <strong className="tabular-nums text-slate-950">
              {formatVnd(payslip.paidAmount)}
            </strong>
          </p>
        ) : null}
        {payslip.note ? (
          <p className="mt-1 text-[10px] text-slate-700">
            Ghi chú: {payslip.note}
          </p>
        ) : null}
      </section>

      {/* Chỗ ký cuối phiếu */}
      <footer className="payroll-print-avoid-break mt-2 border-t border-slate-300 pt-2">
        <div className="mb-2 flex flex-wrap items-center justify-between gap-2 text-[10px] text-slate-600">
          <span>Ngày giờ in: {printedAtLabel} (Asia/Ho_Chi_Minh)</span>
          <span>Đơn vị tiền tệ: VND</span>
        </div>
        <div className="grid grid-cols-2 gap-6 text-center">
          <div>
            <p className="text-[11px] font-bold text-slate-950">Người nhận</p>
            <p className="text-[9.5px] italic text-slate-500">
              (Ký, ghi rõ họ tên)
            </p>
            <div className="h-12" />
            <p className="text-[11px] font-semibold text-slate-900">
              {payslip.fullName}
            </p>
          </div>
          <div>
            <p className="text-[11px] font-bold text-slate-950">Người lập</p>
            <p className="text-[9.5px] italic text-slate-500">
              (Ký, ghi rõ họ tên)
            </p>
            <div className="h-12" />
            <p className="text-[11px] font-semibold text-slate-900">
              {preparerName}
            </p>
          </div>
        </div>
      </footer>
    </article>
  );
}

interface PayrollBoardPrintDocumentProps {
  month: string;
  payslips: MockPayslip[];
  companyName: string;
  branchLabel: string;
  filterSummary?: string;
  printedAtLabel: string;
  preparerName: string;
}

export function PayrollBoardPrintDocument({
  month,
  payslips,
  companyName,
  branchLabel,
  filterSummary,
  printedAtLabel,
  preparerName,
}: PayrollBoardPrintDocumentProps) {
  const totals = useMemo(() => {
    let salaryByWorkUnits = 0;
    let totalBonus = 0;
    let grossTotal = 0;
    let deductions = 0;
    let previousDebt = 0;
    let netPay = 0;
    let negativeCount = 0;

    for (const p of payslips) {
      salaryByWorkUnits += p.salaryByWorkUnits;
      totalBonus += p.totalBonus;
      grossTotal += p.grossTotal;
      deductions += computeDeductionsExcludingPreviousDebt(p);
      previousDebt += p.previousDebt;
      netPay += p.netPay;
      if (p.netPay < 0) negativeCount += 1;
    }

    return {
      salaryByWorkUnits,
      totalBonus,
      grossTotal,
      deductions,
      previousDebt,
      netPay,
      negativeCount,
    };
  }, [payslips]);

  return (
    <article
      data-print-board="true"
      className="mx-auto w-full max-w-[297mm] rounded-xl border border-slate-300 bg-white p-5 text-[10.5px] leading-[1.35] text-slate-900 shadow-sm print:max-w-none print:border-0 print:p-0 print:shadow-none"
    >
      <header className="flex items-start justify-between gap-4 border-b-2 border-slate-800 pb-2.5">
        <div>
          <p className="text-[13px] font-bold uppercase tracking-wide text-slate-950">
            {companyName}
          </p>
          <p className="text-[11px] font-medium text-slate-700">{branchLabel}</p>
        </div>
        <div className="text-right text-[10px] text-slate-600">
          <p>Ngày giờ in: {printedAtLabel} (Asia/Ho_Chi_Minh)</p>
          <p>Đơn vị tiền tệ: VND · Tổng số: {payslips.length} phiếu</p>
        </div>
      </header>

      <div className="my-3 text-center">
        <h1 className="text-[15px] font-bold uppercase tracking-wide text-slate-950">
          DANH SÁCH BẢNG LƯƠNG THÁNG {formatMonthMmYyyy(month)}
        </h1>
        {filterSummary ? (
          <p className="mt-0.5 text-[10px] text-slate-600">
            Bộ lọc: {filterSummary}
          </p>
        ) : null}
      </div>

      <table className="w-full border-collapse border border-slate-400 text-[10px]">
        <thead>
          <tr className="bg-slate-100 text-slate-900">
            <th className="border border-slate-400 px-1.5 py-1.5 text-center font-bold">
              STT
            </th>
            <th className="border border-slate-400 px-1.5 py-1.5 text-left font-bold">
              ID lương
            </th>
            <th className="border border-slate-400 px-1.5 py-1.5 text-left font-bold">
              Mã NV
            </th>
            <th className="border border-slate-400 px-1.5 py-1.5 text-left font-bold">
              Họ và tên
            </th>
            <th className="border border-slate-400 px-1.5 py-1.5 text-left font-bold">
              Loại hình
            </th>
            <th className="border border-slate-400 px-1.5 py-1.5 text-left font-bold">
              Chi nhánh
            </th>
            <th className="border border-slate-400 px-1.5 py-1.5 text-right font-bold">
              Công TT
            </th>
            <th className="border border-slate-400 px-1.5 py-1.5 text-right font-bold">
              Lương/Công
            </th>
            <th className="border border-slate-400 px-1.5 py-1.5 text-right font-bold">
              Tổng thưởng
            </th>
            <th className="border border-slate-400 px-1.5 py-1.5 text-right font-bold">
              Lương+Thưởng
            </th>
            <th className="border border-slate-400 px-1.5 py-1.5 text-right font-bold">
              Phạt &amp; KT
            </th>
            <th className="border border-slate-400 px-1.5 py-1.5 text-right font-bold">
              {PAYSLIP_EDITABLE_FIELD_LABELS.previousDebt}
            </th>
            <th className="border border-slate-400 px-1.5 py-1.5 text-right font-bold">
              Thực nhận
            </th>
            <th className="border border-slate-400 px-1.5 py-1.5 text-center font-bold">
              Trạng thái
            </th>
          </tr>
        </thead>
        <tbody>
          {payslips.map((slip, index) => {
            const deductions = computeDeductionsExcludingPreviousDebt(slip);
            return (
              <tr
                key={slip.id}
                className={index % 2 === 1 ? "bg-slate-50/70" : undefined}
              >
                <td className="border border-slate-300 px-1.5 py-1 text-center tabular-nums">
                  {index + 1}
                </td>
                <td className="whitespace-nowrap border border-slate-300 px-1.5 py-1 font-medium tabular-nums">
                  {slip.idLabel}
                </td>
                <td className="whitespace-nowrap border border-slate-300 px-1.5 py-1 tabular-nums">
                  {slip.employeeNo}
                </td>
                <td className="border border-slate-300 px-1.5 py-1 font-medium text-slate-950">
                  <div>{slip.fullName}</div>
                  {slip.positionTitle ? (
                    <div className="text-[9px] font-normal text-slate-500">
                      {slip.positionTitle}
                    </div>
                  ) : null}
                </td>
                <td className="whitespace-nowrap border border-slate-300 px-1.5 py-1">
                  {slip.employmentKind === "FULL_TIME"
                    ? "Full-time"
                    : "Part-time"}
                </td>
                <td className="border border-slate-300 px-1.5 py-1 text-slate-700">
                  {slip.branchName}
                </td>
                <td className="whitespace-nowrap border border-slate-300 px-1.5 py-1 text-right tabular-nums">
                  {formatPayrollNumber(slip.actualWorkUnits)}/
                  {formatPayrollNumber(slip.standardWorkUnits)}
                </td>
                <td className="whitespace-nowrap border border-slate-300 px-1.5 py-1 text-right tabular-nums">
                  {formatVnd(slip.salaryByWorkUnits)}
                </td>
                <td className="whitespace-nowrap border border-slate-300 px-1.5 py-1 text-right tabular-nums text-emerald-800">
                  {formatVnd(slip.totalBonus)}
                </td>
                <td className="whitespace-nowrap border border-slate-300 px-1.5 py-1 text-right font-medium tabular-nums">
                  {formatVnd(slip.grossTotal)}
                </td>
                <td className="whitespace-nowrap border border-slate-300 px-1.5 py-1 text-right tabular-nums text-rose-700">
                  {formatVnd(deductions)}
                </td>
                <td
                  className={cn(
                    "whitespace-nowrap border border-slate-300 px-1.5 py-1 text-right tabular-nums",
                    slip.previousDebt < 0
                      ? "text-rose-700"
                      : slip.previousDebt > 0
                        ? "font-medium text-emerald-700"
                        : "text-slate-600",
                  )}
                >
                  {formatSignedVnd(slip.previousDebt)}
                </td>
                <td
                  className={cn(
                    "whitespace-nowrap border border-slate-300 px-1.5 py-1 text-right font-bold tabular-nums",
                    slip.netPay < 0 ? "text-red-700" : "text-slate-950",
                  )}
                >
                  <div>{formatVnd(slip.netPay)}</div>
                  {slip.netPay < 0 ? (
                    <div className="text-[8.5px] font-semibold text-red-600">
                      ghi nợ sang tháng sau
                    </div>
                  ) : null}
                </td>
                <td className="whitespace-nowrap border border-slate-300 px-1.5 py-1 text-center">
                  {PAYSLIP_STATUS_LABEL[slip.status]}
                </td>
              </tr>
            );
          })}
        </tbody>
        <tfoot>
          <tr className="bg-slate-200/80 font-bold text-slate-950">
            <td
              colSpan={7}
              className="border border-slate-400 px-2 py-1.5 text-right uppercase"
            >
              Tổng cộng ({payslips.length} phiếu)
            </td>
            <td className="whitespace-nowrap border border-slate-400 px-1.5 py-1.5 text-right tabular-nums">
              {formatVnd(totals.salaryByWorkUnits)}
            </td>
            <td className="whitespace-nowrap border border-slate-400 px-1.5 py-1.5 text-right tabular-nums text-emerald-900">
              {formatVnd(totals.totalBonus)}
            </td>
            <td className="whitespace-nowrap border border-slate-400 px-1.5 py-1.5 text-right tabular-nums">
              {formatVnd(totals.grossTotal)}
            </td>
            <td className="whitespace-nowrap border border-slate-400 px-1.5 py-1.5 text-right tabular-nums text-rose-800">
              {formatVnd(totals.deductions)}
            </td>
            <td
              className={cn(
                "whitespace-nowrap border border-slate-400 px-1.5 py-1.5 text-right tabular-nums",
                totals.previousDebt < 0
                  ? "text-rose-800"
                  : totals.previousDebt > 0
                    ? "text-emerald-800"
                    : "text-slate-700",
              )}
            >
              {formatSignedVnd(totals.previousDebt)}
            </td>
            <td
              className={cn(
                "whitespace-nowrap border border-slate-400 px-1.5 py-1.5 text-right text-[11px] font-extrabold tabular-nums",
                totals.netPay < 0 ? "text-red-700" : "text-slate-950",
              )}
            >
              {formatVnd(totals.netPay)}
            </td>
            <td className="border border-slate-400 px-1.5 py-1.5 text-center text-[9.5px] font-normal text-slate-700">
              {totals.negativeCount > 0 ? `${totals.negativeCount} phiếu âm` : "—"}
            </td>
          </tr>
        </tfoot>
      </table>

      <footer className="payroll-print-avoid-break mt-4 grid grid-cols-2 gap-10 text-center">
        <div>
          <p className="text-[11px] font-bold text-slate-950">Người lập bảng</p>
          <p className="text-[9.5px] italic text-slate-500">
            (Ký, ghi rõ họ tên)
          </p>
          <div className="h-14" />
          <p className="text-[11px] font-semibold text-slate-900">
            {preparerName}
          </p>
        </div>
        <div>
          <p className="text-[11px] font-bold text-slate-950">
            Quản lý / Kế toán duyệt
          </p>
          <p className="text-[9.5px] italic text-slate-500">
            (Ký, ghi rõ họ tên)
          </p>
          <div className="h-14" />
          <p className="text-[11px] font-semibold text-slate-900">
            &nbsp;
          </p>
        </div>
      </footer>
    </article>
  );
}

interface PayrollPrintPreviewDialogProps {
  job: PayrollPrintJob | null;
  onOpenChange: (open: boolean) => void;
}

export function PayrollPrintPreviewDialog({
  job,
  onOpenChange,
}: PayrollPrintPreviewDialogProps) {
  const { data: branding } = useCompanyBranding();
  const [mounted, setMounted] = useState(false);
  const [printedAt, setPrintedAt] = useState<Date>(() => new Date());

  useEffect(() => {
    setMounted(true);
  }, []);

  useEffect(() => {
    if (job) {
      setPrintedAt(new Date());
    }
  }, [job]);

  useEffect(() => {
    if (!job) return;
    document.body.dataset.payrollPrintActive = "true";
    return () => {
      delete document.body.dataset.payrollPrintActive;
    };
  }, [job]);

  const companyName = branding?.companyName?.trim() || "Nexus ECM";
  const printedAtLabel = useMemo(
    () => formatVnPrintTimestamp(printedAt),
    [printedAt],
  );

  if (!job || !job.payslips.length) return null;

  const isLandscape = job.mode === "board";
  const preparerName = job.preparerName?.trim() || "Người lập phiếu";
  const pageRuleCss = isLandscape
    ? "@media print { @page { size: A4 landscape; margin: 10mm; } }"
    : "@media print { @page { size: A4 portrait; margin: 10mm; } }";

  const dialogTitle =
    job.mode === "board"
      ? `Xem trước bản in — Bảng lương tháng ${formatMonthMmYyyy(job.month)}`
      : job.mode === "batch"
        ? `Xem trước bản in hàng loạt (${job.payslips.length} phiếu)`
        : `Xem trước bản in — Phiếu lương ${job.payslips[0].idLabel}`;

  const paperHint =
    job.mode === "board"
      ? "Khổ A4 ngang · Bảng tổng hợp theo bộ lọc đang chọn"
      : job.mode === "batch"
        ? `Khổ A4 dọc · ${job.payslips.length} phiếu lương tách trang riêng`
        : "Khổ A4 dọc · 1 phiếu lương cá nhân";

  const renderDocumentContent = () => {
    if (job.mode === "board") {
      return (
        <PayrollBoardPrintDocument
          month={job.month}
          payslips={job.payslips}
          companyName={companyName}
          branchLabel={job.branchLabel || "Tất cả chi nhánh"}
          filterSummary={job.filterSummary}
          printedAtLabel={printedAtLabel}
          preparerName={preparerName}
        />
      );
    }

    return (
      <div className="space-y-6 print:space-y-0">
        {job.payslips.map((slip, index) => (
          <PayslipPrintDocument
            key={slip.id}
            payslip={slip}
            companyName={companyName}
            printedAtLabel={printedAtLabel}
            preparerName={preparerName}
            pageIndex={index}
            totalPages={job.payslips.length}
          />
        ))}
      </div>
    );
  };

  return (
    <>
      <Dialog open={Boolean(job)} onOpenChange={onOpenChange}>
        <DialogContent
          className={cn(
            "z-[60] flex max-h-[94dvh] flex-col overflow-hidden p-0 print:hidden",
            isLandscape ? "max-w-[96vw] xl:max-w-[1220px]" : "max-w-4xl",
          )}
        >
          <div className="flex flex-wrap items-center justify-between gap-3 border-b border-border bg-card px-4 py-3 pr-14 sm:px-6">
            <div className="min-w-0">
              <DialogTitle className="!text-base sm:!text-lg">
                {dialogTitle}
              </DialogTitle>
              <DialogDescription className="sr-only">
                Bản xem trước trước khi in hoặc lưu PDF phiếu lương và bảng lương
              </DialogDescription>
              <p className="mt-0.5 text-xs text-ink-muted">{paperHint}</p>
            </div>

            <div className="flex items-center gap-2">
              <Button
                type="button"
                size="sm"
                onClick={() => window.print()}
              >
                <Printer className="size-4" /> In phiếu
              </Button>
              <Button
                type="button"
                size="sm"
                variant="secondary"
                onClick={() => onOpenChange(false)}
              >
                <X className="size-4" /> Đóng
              </Button>
            </div>
          </div>

          <div className="min-h-0 flex-1 overflow-auto bg-slate-200/70 p-4 sm:p-6">
            {renderDocumentContent()}
          </div>
        </DialogContent>
      </Dialog>

      {mounted
        ? createPortal(
            <div
              id="payroll-print-portal"
              className="payroll-print-portal"
              aria-hidden="true"
              data-print-mode={job.mode}
            >
              <style>{pageRuleCss}</style>
              {renderDocumentContent()}
            </div>,
            document.body,
          )
        : null}
    </>
  );
}
