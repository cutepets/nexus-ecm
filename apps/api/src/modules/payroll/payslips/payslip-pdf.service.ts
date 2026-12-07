import { Injectable, Logger } from '@nestjs/common';
import * as fs from 'fs';
import PDFDocument from 'pdfkit';
import {
  isoDateInTimeZone,
  resolveSafeTimezone,
} from '../../../common/utils/company-time';
import {
  PAYMENT_METHOD_LABELS,
  PAYSLIP_STATUS_LABELS,
  type PayslipDetailResponse,
} from './dto';

@Injectable()
export class PayslipPdfService {
  private readonly logger = new Logger(PayslipPdfService.name);
  private readonly regularFontPath: string | null;
  private readonly boldFontPath: string | null;

  constructor() {
    this.regularFontPath = this.resolveFontPath('DejaVuSans.ttf');
    this.boldFontPath = this.resolveFontPath('DejaVuSans-Bold.ttf');
  }

  private resolveFontPath(filename: string): string | null {
    try {
      const resolved = require.resolve(`dejavu-fonts-ttf/ttf/${filename}`);
      if (fs.existsSync(resolved)) {
        return resolved;
      }
    } catch {
      // Fallback below
    }
    const candidates = [
      `/usr/share/fonts/truetype/dejavu/${filename}`,
      `C:\\Windows\\Fonts\\arial${filename.includes('Bold') ? 'bd' : ''}.ttf`,
    ];
    for (const candidate of candidates) {
      if (fs.existsSync(candidate)) {
        return candidate;
      }
    }
    this.logger.warn(`Vietnamese TTF font ${filename} not found; falling back to built-in font`);
    return null;
  }

  async generatePayslipPdf(detail: PayslipDetailResponse): Promise<{
    buffer: Buffer;
    filename: string;
  }> {
    const safeIdLabel = detail.idLabel.replace(/[^a-zA-Z0-9._-]/g, '_');
    const filename = `phieu-luong-${safeIdLabel}-${detail.payrollMonth}.pdf`;

    const buffer = await new Promise<Buffer>((resolve, reject) => {
      const doc = new PDFDocument({
        size: 'A4',
        margin: 36,
        info: {
          Title: `Phiếu lương ${detail.idLabel} - Tháng ${this.formatMonthVn(detail.payrollMonth)}`,
          Author: detail.companyInfo?.companyName || 'Nexus ECM',
          Subject: `Phiếu lương nhân viên ${detail.employeeNo} - ${detail.fullName}`,
        },
      });

      const chunks: Buffer[] = [];
      doc.on('data', (chunk: Buffer) => chunks.push(chunk));
      doc.on('end', () => resolve(Buffer.concat(chunks)));
      doc.on('error', reject);

      const fontRegular = this.regularFontPath ? 'VNRegular' : 'Helvetica';
      const fontBold = this.boldFontPath ? 'VNBold' : 'Helvetica-Bold';
      if (this.regularFontPath) {
        doc.registerFont('VNRegular', this.regularFontPath);
      }
      if (this.boldFontPath) {
        doc.registerFont('VNBold', this.boldFontPath);
      }

      const left = doc.page.margins.left;
      const pageWidth = doc.page.width - doc.page.margins.left - doc.page.margins.right;
      const right = left + pageWidth;
      const tz = resolveSafeTimezone(detail.companyInfo?.timezone);

      // 1. Company Header
      doc
        .font(fontBold)
        .fontSize(13)
        .fillColor('#0F172A')
        .text(detail.companyInfo?.companyName || 'Nexus ECM', left, doc.y, {
          width: pageWidth * 0.65,
        });

      const headerTopY = doc.page.margins.top;
      const metaLines: string[] = [];
      if (detail.companyInfo?.showCompanyTaxOnPayslip && detail.companyInfo?.taxCode) {
        metaLines.push(`MST: ${detail.companyInfo.taxCode}`);
      }
      if (detail.companyInfo?.address) {
        metaLines.push(`Địa chỉ: ${detail.companyInfo.address}`);
      }
      const contactParts: string[] = [];
      if (detail.companyInfo?.phone) contactParts.push(`ĐT: ${detail.companyInfo.phone}`);
      if (detail.companyInfo?.email) contactParts.push(`Email: ${detail.companyInfo.email}`);
      if (contactParts.length > 0) metaLines.push(contactParts.join(' · '));

      if (metaLines.length > 0) {
        doc
          .font(fontRegular)
          .fontSize(8.5)
          .fillColor('#475569')
          .text(metaLines.join('\n'), left, doc.y + 2, {
            width: pageWidth * 0.65,
          });
      }

      const statusLabel = this.buildStatusBadgeText(detail);
      doc
        .font(fontBold)
        .fontSize(9)
        .fillColor('#1E40AF')
        .text(`Mã phiếu: ${detail.idLabel}`, left + pageWidth * 0.65, headerTopY, {
          width: pageWidth * 0.35,
          align: 'right',
        });
      doc
        .font(fontRegular)
        .fontSize(8.5)
        .fillColor('#334155')
        .text(`Trạng thái: ${statusLabel}`, left + pageWidth * 0.65, doc.y + 2, {
          width: pageWidth * 0.35,
          align: 'right',
        });
      if (detail.status === 'PENDING_CONFIRM' && detail.autoConfirmDueAt) {
        doc
          .font(fontRegular)
          .fontSize(8)
          .fillColor('#B45309')
          .text(
            `Hạn xác nhận: ${this.formatDateVn(detail.autoConfirmDueAt, tz)}`,
            left + pageWidth * 0.65,
            doc.y + 2,
            { width: pageWidth * 0.35, align: 'right' },
          );
      }

      doc.y = Math.max(doc.y, headerTopY + 46);
      this.drawDivider(doc, left, right, '#CBD5E1');

      // 2. Title
      doc
        .font(fontBold)
        .fontSize(15)
        .fillColor('#0F172A')
        .text(
          `PHIẾU LƯƠNG THÁNG ${this.formatMonthVn(detail.payrollMonth)}`,
          left,
          doc.y + 6,
          { width: pageWidth, align: 'center' },
        );
      doc.moveDown(0.5);

      // 3. Employee Info Box
      const infoStartY = doc.y;
      const halfW = pageWidth / 2 - 8;
      const empLeftLines = [
        `Nhân viên: ${detail.fullName} (${detail.employeeNo})`,
        `Chi nhánh: ${detail.branchName || '—'}`,
        `Phòng ban / Chức vụ: ${[detail.departmentName, detail.positionTitle].filter(Boolean).join(' · ') || '—'}`,
        `Loại hình: ${detail.employmentKind === 'PART_TIME' ? 'Part-time' : 'Full-time'}`,
      ];
      const bankText = detail.bankInfo?.bankAccount
        ? `${detail.bankInfo.bankName ? `${detail.bankInfo.bankName} - ` : ''}${detail.bankInfo.bankAccount}`
        : 'Chưa cập nhật';
      const empRightLines = [
        `Công chuẩn / Thực tế: ${detail.standardWorkUnits} / ${this.formatNum(detail.actualWorkUnits)} công`,
        `Giờ thường / OT: ${this.formatNum(detail.regularHours)}h / ${this.formatNum(detail.overtimeHours)}h (Tổng ${this.formatNum(detail.totalHours)}h)`,
        `Ngày chính thức / Thử việc: ${detail.officialDays} / ${detail.probationDays} ngày`,
        `Tài khoản nhận lương: ${bankText}`,
      ];

      doc
        .roundedRect(left, infoStartY, pageWidth, 68, 4)
        .fillAndStroke('#F8FAFC', '#E2E8F0');

      doc
        .font(fontRegular)
        .fontSize(8.5)
        .fillColor('#1E293B')
        .text(empLeftLines.join('\n'), left + 10, infoStartY + 8, {
          width: halfW,
          lineGap: 3,
        });
      doc
        .font(fontRegular)
        .fontSize(8.5)
        .fillColor('#1E293B')
        .text(empRightLines.join('\n'), left + halfW + 18, infoStartY + 8, {
          width: halfW,
          lineGap: 3,
        });

      doc.y = infoStartY + 78;

      // 4. Section I — Earnings
      this.drawSectionHeader(doc, left, pageWidth, fontBold, 'I. CÁC KHOẢN THU NHẬP');
      const earningRows: Array<[string, string]> = [];
      earningRows.push([
        `Lương theo công (${this.formatNum(detail.actualWorkUnits)} công × ${this.formatVnd(detail.hourlyRate)}/h)`,
        this.formatVnd(detail.salaryByWorkUnits),
      ]);
      if (detail.segments && detail.segments.length > 1) {
        for (const seg of detail.segments) {
          earningRows.push([
            `   • Đoạn ${this.formatIsoShort(seg.fromDate)} → ${this.formatIsoShort(seg.toDate)} (${this.formatNum(seg.workUnits)} công${seg.isProbation ? `, TV ${seg.probationRate}%` : ''})`,
            this.formatVnd(seg.amount),
          ]);
        }
      }
      if (detail.attendanceBonus > 0) {
        earningRows.push(['Thưởng chuyên cần', this.formatVnd(detail.attendanceBonus)]);
      }
      if (detail.holidayBonus > 0) {
        earningRows.push(['Thưởng ngày lễ', this.formatVnd(detail.holidayBonus)]);
      }
      if (detail.pointBonus > 0) {
        earningRows.push(['Thưởng điểm', this.formatVnd(detail.pointBonus)]);
      }
      if (detail.salesBonus > 0) {
        earningRows.push([
          `Thưởng doanh số (${detail.salesBonusRate}% × ${this.formatVnd(detail.salesRevenue)})`,
          this.formatVnd(detail.salesBonus),
        ]);
      }
      if (detail.spaBonus > 0) {
        earningRows.push([
          `Thưởng doanh số SPA (${detail.spaBonusRate}% × ${this.formatVnd(detail.spaRevenue)})`,
          this.formatVnd(detail.spaBonus),
        ]);
      }
      if (detail.hotelBonus > 0) {
        earningRows.push(['Thưởng Hotel', this.formatVnd(detail.hotelBonus)]);
      }
      if (detail.otherBonus > 0) {
        earningRows.push(['Thưởng khác', this.formatVnd(detail.otherBonus)]);
        for (const item of detail.otherBonusItems ?? []) {
          earningRows.push([
            `   • ${item.reason || 'Thưởng khác'}`,
            this.formatVnd(item.amount),
          ]);
        }
      }

      this.drawKeyValueTable(doc, left, pageWidth, fontRegular, fontBold, earningRows, {
        label: 'Tổng thu nhập (Gross)',
        value: this.formatVnd(detail.grossPay),
        highlightColor: '#0F172A',
      });

      doc.moveDown(0.5);

      // 5. Section II — Deductions & Advances
      this.drawSectionHeader(
        doc,
        left,
        pageWidth,
        fontBold,
        'II. CÁC KHOẢN KHẤU TRỪ, TẠM ỨNG & CÔNG NỢ',
      );
      const deductionRows: Array<[string, string]> = [];
      if (detail.latePenalty > 0) {
        deductionRows.push([
          `Phạt đi muộn (${detail.lateMinutes} phút)`,
          `-${this.formatVnd(detail.latePenalty)}`,
        ]);
      }
      if ((detail.earlyLeavePenalty ?? 0) > 0) {
        deductionRows.push([
          `Phạt về sớm (${detail.earlyLeaveMinutes ?? 0} phút)`,
          `-${this.formatVnd(detail.earlyLeavePenalty)}`,
        ]);
      }
      if (detail.missingPunchPenalty > 0) {
        deductionRows.push([
          `Phạt quên chấm công (${detail.missingPunchCount} lần)`,
          `-${this.formatVnd(detail.missingPunchPenalty)}`,
        ]);
      }
      if (detail.workPenalty > 0) {
        deductionRows.push(['Phạt công việc', `-${this.formatVnd(detail.workPenalty)}`]);
      }
      if (detail.workCompensationPenalty > 0) {
        deductionRows.push([
          'Đền hàng / đền ship',
          `-${this.formatVnd(detail.workCompensationPenalty)}`,
        ]);
      }
      if (detail.socialInsuranceDeduction > 0) {
        deductionRows.push([
          `BHXH người lao động (${detail.socialInsuranceRate}% × ${this.formatVnd(detail.socialInsuranceSalary)})`,
          `-${this.formatVnd(detail.socialInsuranceDeduction)}`,
        ]);
      }
      if (detail.otherDeduction > 0) {
        deductionRows.push(['Trừ khác', `-${this.formatVnd(detail.otherDeduction)}`]);
        for (const item of detail.otherPenaltyItems ?? []) {
          deductionRows.push([
            `   • ${item.reason || 'Trừ khác'}`,
            `-${this.formatVnd(item.amount)}`,
          ]);
        }
      }
      if (detail.advanceDeduction > 0) {
        deductionRows.push([
          'Trừ tạm ứng lương',
          `-${this.formatVnd(detail.advanceDeduction)}`,
        ]);
        for (const item of detail.salaryAdvanceItems ?? []) {
          const datePart = item.advanceDate
            ? ` (${this.formatIsoShort(item.advanceDate)})`
            : '';
          deductionRows.push([
            `   • ${item.reason || 'Tạm ứng'}${datePart}`,
            `-${this.formatVnd(item.amount)}`,
          ]);
        }
      }
      if (detail.previousDebt < 0) {
        deductionRows.push([
          'Nợ kỳ trước mang sang (NV nợ công ty)',
          `-${this.formatVnd(Math.abs(detail.previousDebt))}`,
        ]);
      } else if (detail.previousDebt > 0) {
        deductionRows.push([
          'Dư kỳ trước cộng thêm (Công ty trả bổ sung)',
          `+${this.formatVnd(detail.previousDebt)}`,
        ]);
      }
      if (deductionRows.length === 0) {
        deductionRows.push(['Không phát sinh khấu trừ trong kỳ', '0 đ']);
      }

      this.drawKeyValueTable(doc, left, pageWidth, fontRegular, fontBold, deductionRows, {
        label: 'Tổng khấu trừ',
        value: detail.totalDeductions > 0 ? `-${this.formatVnd(detail.totalDeductions)}` : '0 đ',
        highlightColor: '#991B1B',
      });

      doc.moveDown(0.7);

      // 6. Section III — Net Pay & Payment Summary Box
      this.ensurePageSpace(doc, 110);
      const netBoxY = doc.y;
      const paymentLines: string[] = [];
      if (detail.paymentMethod) {
        paymentLines.push(
          `Hình thức chi trả: ${PAYMENT_METHOD_LABELS[detail.paymentMethod] ?? detail.paymentMethod}`,
        );
      }
      if (detail.paidAmount !== null) {
        paymentLines.push(`Số tiền đã chi: ${this.formatVnd(detail.paidAmount)}`);
      }
      if (detail.remainingDebtAmount !== 0) {
        const debtDesc =
          detail.remainingDebtAmount < 0
            ? `NV nợ chuyển kỳ sau: ${this.formatVnd(Math.abs(detail.remainingDebtAmount))}`
            : `Còn lại chuyển kỳ sau: ${this.formatVnd(detail.remainingDebtAmount)}`;
        paymentLines.push(debtDesc);
      }
      if (detail.paidAt) {
        paymentLines.push(`Ngày chi: ${this.formatDateVn(detail.paidAt, tz)}`);
      }
      if (detail.status === 'NOT_PAID' && detail.notPaidReason) {
        paymentLines.push(`Lý do không thanh toán: ${detail.notPaidReason}`);
      }
      if (detail.note) {
        paymentLines.push(`Ghi chú: ${detail.note}`);
      }

      const boxHeight = Math.max(54, 42 + paymentLines.length * 13);
      doc
        .roundedRect(left, netBoxY, pageWidth, boxHeight, 5)
        .fillAndStroke('#EFF6FF', '#93C5FD');

      doc
        .font(fontBold)
        .fontSize(11)
        .fillColor('#1E3A8A')
        .text('THỰC LĨNH (NET PAY)', left + 12, netBoxY + 11, {
          width: pageWidth * 0.5,
        });
      doc
        .font(fontBold)
        .fontSize(14)
        .fillColor(detail.netPay < 0 ? '#DC2626' : '#047857')
        .text(this.formatVnd(detail.netPay), left + pageWidth * 0.5, netBoxY + 9, {
          width: pageWidth * 0.5 - 12,
          align: 'right',
        });

      if (paymentLines.length > 0) {
        doc
          .font(fontRegular)
          .fontSize(8.5)
          .fillColor('#1E293B')
          .text(paymentLines.join('\n'), left + 12, netBoxY + 34, {
            width: pageWidth - 24,
            lineGap: 2,
          });
      }

      doc.y = netBoxY + boxHeight + 12;

      // 7. Footer Note & Signatures
      this.ensurePageSpace(doc, 90);
      if (detail.companyInfo?.payslipFooterNote) {
        doc
          .font(fontRegular)
          .fontSize(8.5)
          .fillColor('#475569')
          .text(detail.companyInfo.payslipFooterNote, left, doc.y, {
            width: pageWidth,
          });
        doc.moveDown(0.6);
      }

      const sigY = doc.y + 6;
      doc
        .font(fontBold)
        .fontSize(9)
        .fillColor('#334155')
        .text('NHÂN VIÊN XÁC NHẬN', left, sigY, {
          width: pageWidth / 2,
          align: 'center',
        });
      doc
        .font(fontBold)
        .fontSize(9)
        .fillColor('#334155')
        .text('NGƯỜI LẬP BIỂU / KẾ TOÁN', left + pageWidth / 2, sigY, {
          width: pageWidth / 2,
          align: 'center',
        });

      doc
        .font(fontRegular)
        .fontSize(8)
        .fillColor('#64748B')
        .text(
          detail.confirmedAt
            ? `${detail.autoConfirmed ? 'Tự động xác nhận' : detail.confirmedOnBehalf ? 'Quản lý xác nhận thay' : 'Đã xác nhận'} ngày ${this.formatDateVn(detail.confirmedAt, tz)}`
            : '(Ký và ghi rõ họ tên)',
          left,
          sigY + 14,
          { width: pageWidth / 2, align: 'center' },
        );
      doc
        .font(fontRegular)
        .fontSize(8)
        .fillColor('#64748B')
        .text(
          `Xuất ngày ${this.formatDateVn(new Date().toISOString(), tz)}`,
          left + pageWidth / 2,
          sigY + 14,
          { width: pageWidth / 2, align: 'center' },
        );

      doc.end();
    });

    return { buffer, filename };
  }

  private drawSectionHeader(
    doc: PDFKit.PDFDocument,
    left: number,
    width: number,
    fontBold: string,
    title: string,
  ): void {
    this.ensurePageSpace(doc, 36);
    const y = doc.y;
    doc.rect(left, y, width, 20).fill('#E2E8F0');
    doc
      .font(fontBold)
      .fontSize(9)
      .fillColor('#0F172A')
      .text(title, left + 8, y + 5, { width: width - 16 });
    doc.y = y + 24;
  }

  private drawKeyValueTable(
    doc: PDFKit.PDFDocument,
    left: number,
    width: number,
    fontRegular: string,
    fontBold: string,
    rows: Array<[string, string]>,
    totalRow: { label: string; value: string; highlightColor: string },
  ): void {
    const labelW = width * 0.72;
    const valW = width * 0.28;

    for (const [label, value] of rows) {
      this.ensurePageSpace(doc, 22);
      const y = doc.y;
      const isSub = label.startsWith('   •');
      doc
        .font(fontRegular)
        .fontSize(isSub ? 8 : 8.5)
        .fillColor(isSub ? '#475569' : '#1E293B')
        .text(label, left + 8, y, { width: labelW - 12 });
      const afterLabelY = doc.y;
      doc
        .font(fontRegular)
        .fontSize(isSub ? 8 : 8.5)
        .fillColor(isSub ? '#475569' : '#0F172A')
        .text(value, left + labelW, y, { width: valW - 8, align: 'right' });
      doc.y = Math.max(afterLabelY, doc.y) + 3;
      this.drawDivider(doc, left + 4, left + width - 4, '#F1F5F9');
      doc.y += 3;
    }

    this.ensurePageSpace(doc, 24);
    const ty = doc.y + 1;
    doc.rect(left, ty, width, 20).fill('#F8FAFC');
    doc
      .font(fontBold)
      .fontSize(9)
      .fillColor(totalRow.highlightColor)
      .text(totalRow.label, left + 8, ty + 4, { width: labelW - 12 });
    doc
      .font(fontBold)
      .fontSize(9)
      .fillColor(totalRow.highlightColor)
      .text(totalRow.value, left + labelW, ty + 4, {
        width: valW - 8,
        align: 'right',
      });
    doc.y = ty + 24;
  }

  private drawDivider(
    doc: PDFKit.PDFDocument,
    x1: number,
    x2: number,
    color: string,
  ): void {
    const y = doc.y;
    doc
      .save()
      .moveTo(x1, y)
      .lineTo(x2, y)
      .lineWidth(0.6)
      .strokeColor(color)
      .stroke()
      .restore();
  }

  private ensurePageSpace(doc: PDFKit.PDFDocument, neededHeight: number): void {
    const bottomLimit = doc.page.height - doc.page.margins.bottom;
    if (doc.y + neededHeight > bottomLimit) {
      doc.addPage();
    }
  }

  private buildStatusBadgeText(detail: PayslipDetailResponse): string {
    const base = PAYSLIP_STATUS_LABELS[detail.status] ?? detail.status;
    if (detail.status === 'CONFIRMED') {
      if (detail.autoConfirmed) return `${base} (Tự động xác nhận)`;
      if (detail.confirmedOnBehalf) return `${base} (Xác nhận thay)`;
    }
    if (detail.status === 'DEBT' && detail.isPartialPayment) {
      return `${base} (Chi một phần)`;
    }
    return base;
  }

  private formatVnd(value: number): string {
    const rounded = Math.round(Number(value) || 0);
    const sign = rounded < 0 ? '-' : '';
    const abs = Math.abs(rounded).toString().replace(/\B(?=(\d{3})+(?!\d))/g, '.');
    return `${sign}${abs} đ`;
  }

  private formatNum(value: number): string {
    const num = Number(value) || 0;
    return Number.isInteger(num) ? String(num) : num.toFixed(2).replace(/\.?0+$/, '');
  }

  private formatMonthVn(payrollMonth: string): string {
    const [year, month] = payrollMonth.split('-');
    return `${month}/${year}`;
  }

  private formatIsoShort(isoDate: string): string {
    const parts = isoDate.slice(0, 10).split('-');
    if (parts.length !== 3) return isoDate;
    return `${parts[2]}/${parts[1]}/${parts[0]}`;
  }

  private formatDateVn(isoTimestamp: string, tz: string): string {
    const date = new Date(isoTimestamp);
    if (Number.isNaN(date.getTime())) return isoTimestamp;
    return this.formatIsoShort(isoDateInTimeZone(date, tz));
  }
}
