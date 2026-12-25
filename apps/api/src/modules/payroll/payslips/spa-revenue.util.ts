import { Prisma } from '@nexus/database';
import type { PrismaService } from '../../../core/prisma/prisma.service';

/**
 * Doanh số Spa nhận từ SAPO (contracts/nexus-integrations.md, payload `spa_monthly`).
 * Sổ nhận là IntegrationKpiEvent; bản mới nhất theo (tháng, nhân viên, chi nhánh) thay bản cũ.
 * Tổng các chi nhánh được ghi vào ô spaRevenue (nguồn API) của phiếu nháp chưa khóa,
 * không bao giờ đè số nhập tay.
 */
export const SPA_MONTHLY_TYPE = 'spa_monthly';
export const SPA_FIRST_MONTH = '2026-12';
export const SPA_INPUT_REASON = 'Doanh số Spa từ SAPO';

export interface SpaTicket {
  code: string;
  amount: number;
}

export interface SpaLedgerEntry {
  employeeId: string;
  branchId: string;
  salesAmount: number;
  orderCount: number;
  version: number;
  tickets: SpaTicket[];
}

export async function loadSpaLedger(
  prisma: PrismaService,
  month: string,
  employeeId?: string,
): Promise<SpaLedgerEntry[]> {
  if (!prisma.integrationKpiEvent?.findMany) return [];
  const events = await prisma.integrationKpiEvent.findMany({
    where: {
      ...(employeeId ? { employeeId } : {}),
      AND: [
        { payload: { path: ['type'], equals: SPA_MONTHLY_TYPE } },
        { payload: { path: ['month'], equals: month } },
      ],
    },
    orderBy: { createdAt: 'asc' },
  });

  const latest = new Map<string, SpaLedgerEntry>();
  for (const event of events) {
    const payload = (event.payload ?? {}) as {
      version?: number;
      tickets?: SpaTicket[];
    };
    const version = Number(payload.version ?? 0);
    const key = `${event.employeeId}|${event.branchId}`;
    const held = latest.get(key);
    if (held && held.version > version) continue;
    latest.set(key, {
      employeeId: event.employeeId,
      branchId: event.branchId,
      salesAmount: Number(event.salesAmount),
      orderCount: event.orderCount,
      version,
      tickets: Array.isArray(payload.tickets) ? payload.tickets : [],
    });
  }
  return [...latest.values()];
}

/** Chỉ kỳ lương khóa mới chặn số Spa; khóa bảng công không chặn. */
export async function isSpaMonthLocked(prisma: PrismaService, month: string): Promise<boolean> {
  const period = await prisma.payrollPeriod.findUnique({
    where: { payrollMonth: month },
    select: { status: true },
  });
  return period?.status === 'LOCKED';
}

/**
 * Ghi tổng doanh số đã nhận vào phiếu nháp của nhân viên. Gọi lại nhiều lần không đổi kết quả.
 * Trả về true nếu ô spaRevenue thay đổi (phiếu được đánh dấu cần tính lại).
 */
export async function applySpaRevenue(
  prisma: PrismaService,
  employeeId: string,
  month: string,
): Promise<boolean> {
  if (month < SPA_FIRST_MONTH) return false;
  const entries = await loadSpaLedger(prisma, month, employeeId);
  if (!entries.length) return false;

  const payslip = await prisma.payslip.findUnique({
    where: { employeeId_payrollMonth: { employeeId, payrollMonth: month } },
    select: {
      id: true,
      status: true,
      inputs: {
        where: { fieldKey: 'spaRevenue' },
        select: { source: true, numericValue: true },
      },
    },
  });
  if (!payslip || payslip.status !== 'DRAFT') return false;

  const total = entries.reduce((sum, entry) => sum + entry.salesAmount, 0);
  const current = payslip.inputs[0];
  if (current?.source === 'API' && Number(current.numericValue) === total) return false;
  if (await isSpaMonthLocked(prisma, month)) return false;

  const data = {
    numericValue: new Prisma.Decimal(total),
    source: 'API' as const,
    reason: SPA_INPUT_REASON,
    // Có số từ app Spa thì dùng số đó; số nhập tay cũ được giữ lại để tra cứu.
    ...(current?.source === 'MANUAL'
      ? { textValue: `manual:${Number(current.numericValue)}` }
      : {}),
  };
  await prisma.payslipInput.upsert({
    where: {
      payslipId_fieldKey: { payslipId: payslip.id, fieldKey: 'spaRevenue' },
    },
    create: { payslipId: payslip.id, fieldKey: 'spaRevenue', ...data },
    update: data,
  });
  const now = new Date();
  await prisma.payslip.updateMany({
    where: { id: payslip.id, status: 'DRAFT' },
    data: {
      needsRecalc: true,
      dirtySince: now,
      recalcUpdatedAt: now,
      recalcVersion: { increment: 1 },
    },
  });
  return true;
}
