/**
 * READ-ONLY audit script (Item 946 - Stage 2A)
 *
 * Scans historical AttendanceSession records suspected of having been directly overwritten
 * by legacy AttendanceCorrectionRequest approvals (before Actual/Effective separation):
 *   - Session has `checkInPhotoUrl IS NULL` or `checkOutPhotoUrl IS NULL`
 *   - Session timestamp matches `proposedCheckIn`/`proposedCheckOut` (or 2) of a correction
 *     request that is APPROVED or was previously APPROVED (even if later reopened via CANCEL_APPROVAL)
 *   - Session has NO Admin direct-edit AuditLog (`ADMIN_EDIT`)
 *
 * Separates findings strictly by PayrollPeriod status (`UNLOCKED` vs `LOCKED`).
 * Strictly READ-ONLY: performs only SELECT queries and never mutates the database.
 *
 * Usage:
 *   pnpm --dir apps/api exec tsx scripts/audit-legacy-overwritten-attendance.ts [--json]
 */
import { PrismaClient } from '@nexus/database';

interface SuspectedOverwriteCandidate {
  attendanceId: string;
  sessionId: string;
  sequence: number;
  sessionSource: string;
  employeeId: string;
  employeeNo: string;
  fullName: string;
  workDate: string;
  payrollMonth: string;
  payrollPeriodStatus: 'LOCKED' | 'OPEN' | 'NO_PERIOD';
  correctionRequestId: string;
  correctionRequestType: string;
  correctionCurrentStatus: string;
  wasPreviouslyApproved: boolean;
  suspectedFields: Array<'checkInAt' | 'checkOutAt'>;
  sessionCheckInAt: string | null;
  sessionCheckOutAt: string | null;
  proposedCheckIn: string | null;
  proposedCheckOut: string | null;
}

const MATCH_TOLERANCE_MS = 60_000;

function timestampsMatch(a: Date | null | undefined, b: Date | null | undefined): boolean {
  if (!a || !b) return false;
  return Math.abs(a.getTime() - b.getTime()) <= MATCH_TOLERANCE_MS;
}

function isAdminDirectSessionEditLog(log: {
  action: string;
  before: unknown;
  after: unknown;
}): boolean {
  const afterObj =
    log.after && typeof log.after === 'object' && !Array.isArray(log.after)
      ? (log.after as Record<string, unknown>)
      : null;
  if (log.action === 'UPDATE') {
    const isRealCheckOut = afterObj?.checkOut === true;
    return log.before !== null && !isRealCheckOut;
  }
  if (log.action === 'CREATE') {
    return Boolean(afterObj && 'attendanceId' in afterObj);
  }
  return false;
}

async function main() {
  const jsonOutput = process.argv.includes('--json');
  const prisma = new PrismaClient();

  try {
    // 1. Load all correction requests that have proposed punch timestamps and either
    //    are currently APPROVED or have an APPROVED event in AttendanceCorrectionHistory.
    const requests = await prisma.attendanceCorrectionRequest.findMany({
      where: {
        OR: [
          { proposedCheckIn: { not: null } },
          { proposedCheckOut: { not: null } },
          { proposedCheckIn2: { not: null } },
          { proposedCheckOut2: { not: null } },
        ],
        AND: [
          {
            OR: [{ status: 'APPROVED' }, { history: { some: { action: 'APPROVED' } } }],
          },
        ],
      },
      select: {
        id: true,
        employeeId: true,
        attendanceId: true,
        requestType: true,
        workDate: true,
        status: true,
        proposedCheckIn: true,
        proposedCheckOut: true,
        proposedCheckIn2: true,
        proposedCheckOut2: true,
        employee: { select: { id: true, employeeNo: true, fullName: true } },
        history: {
          where: { action: 'APPROVED' },
          select: { id: true, createdAt: true },
          take: 1,
        },
      },
      orderBy: [{ workDate: 'desc' }, { createdAt: 'desc' }],
    });

    const employeeIds = [...new Set(requests.map((r) => r.employeeId))];
    const workDates = [...new Set(requests.map((r) => r.workDate.toISOString().slice(0, 10)))].map(
      (iso) => new Date(`${iso}T00:00:00.000Z`),
    );

    const [attendances, payrollPeriods] = await Promise.all([
      employeeIds.length && workDates.length
        ? prisma.attendance.findMany({
            where: {
              employeeId: { in: employeeIds },
              workDate: { in: workDates },
            },
            select: {
              id: true,
              employeeId: true,
              workDate: true,
              checkInPhotoUrl: true,
              checkOutPhotoUrl: true,
              sessions: {
                orderBy: { sequence: 'asc' },
                select: {
                  id: true,
                  sequence: true,
                  checkInAt: true,
                  checkOutAt: true,
                  checkInPhotoUrl: true,
                  checkOutPhotoUrl: true,
                  source: true,
                },
              },
            },
          })
        : Promise.resolve([]),
      prisma.payrollPeriod.findMany({
        select: { payrollMonth: true, status: true, lockedAt: true },
      }),
    ]);

    const allSessionIds = attendances.flatMap((a) => a.sessions.map((s) => s.id));
    const sessionAuditLogs = allSessionIds.length
      ? await prisma.auditLog.findMany({
          where: {
            entity: 'AttendanceSession',
            entityId: { in: allSessionIds },
            action: { in: ['CREATE', 'UPDATE'] },
          },
          select: {
            entityId: true,
            action: true,
            before: true,
            after: true,
          },
        })
      : [];

    const adminEditedSessionIds = new Set<string>();
    for (const log of sessionAuditLogs) {
      if (log.entityId && isAdminDirectSessionEditLog(log)) {
        adminEditedSessionIds.add(log.entityId);
      }
    }

    const periodStatusByMonth = new Map<string, 'LOCKED' | 'OPEN'>();
    for (const period of payrollPeriods) {
      periodStatusByMonth.set(period.payrollMonth, period.status === 'LOCKED' ? 'LOCKED' : 'OPEN');
    }

    const attendanceByKey = new Map<string, (typeof attendances)[number]>();
    for (const att of attendances) {
      attendanceByKey.set(`${att.employeeId}:${att.workDate.toISOString().slice(0, 10)}`, att);
    }

    const candidates: SuspectedOverwriteCandidate[] = [];

    for (const req of requests) {
      const workDateIso = req.workDate.toISOString().slice(0, 10);
      const att = attendanceByKey.get(`${req.employeeId}:${workDateIso}`);
      if (!att) continue;

      const payrollMonth = workDateIso.slice(0, 7);
      const payrollPeriodStatus = periodStatusByMonth.get(payrollMonth) ?? 'NO_PERIOD';

      for (const session of att.sessions) {
        if (session.source === 'ADMIN_EDIT' || adminEditedSessionIds.has(session.id)) {
          continue;
        }
        const propIn = session.sequence === 2 ? req.proposedCheckIn2 : req.proposedCheckIn;
        const propOut = session.sequence === 2 ? req.proposedCheckOut2 : req.proposedCheckOut;

        const hasInPhoto = Boolean(
          session.checkInPhotoUrl || (session.sequence === 1 && att.checkInPhotoUrl),
        );
        const hasOutPhoto = Boolean(
          session.checkOutPhotoUrl ||
            (session.sequence === att.sessions.length && att.checkOutPhotoUrl),
        );

        const suspectedFields: Array<'checkInAt' | 'checkOutAt'> = [];
        if (!hasInPhoto && timestampsMatch(session.checkInAt, propIn)) {
          suspectedFields.push('checkInAt');
        }
        if (!hasOutPhoto && timestampsMatch(session.checkOutAt, propOut)) {
          suspectedFields.push('checkOutAt');
        }

        if (suspectedFields.length > 0) {
          candidates.push({
            attendanceId: att.id,
            sessionId: session.id,
            sequence: session.sequence,
            sessionSource: session.source,
            employeeId: req.employeeId,
            employeeNo: req.employee.employeeNo,
            fullName: req.employee.fullName,
            workDate: workDateIso,
            payrollMonth,
            payrollPeriodStatus,
            correctionRequestId: req.id,
            correctionRequestType: req.requestType,
            correctionCurrentStatus: req.status,
            wasPreviouslyApproved: req.status === 'APPROVED' || req.history.length > 0,
            suspectedFields,
            sessionCheckInAt: session.checkInAt.toISOString(),
            sessionCheckOutAt: session.checkOutAt ? session.checkOutAt.toISOString() : null,
            proposedCheckIn: propIn ? propIn.toISOString() : null,
            proposedCheckOut: propOut ? propOut.toISOString() : null,
          });
        }
      }
    }

    const unlockedCandidates = candidates.filter((c) => c.payrollPeriodStatus !== 'LOCKED');
    const lockedCandidates = candidates.filter((c) => c.payrollPeriodStatus === 'LOCKED');

    const report = {
      mode: 'READ_ONLY',
      scannedAt: new Date().toISOString(),
      scannedCorrectionRequests: requests.length,
      scannedAttendances: attendances.length,
      totalSuspectedSessions: candidates.length,
      unlockedPeriodCount: unlockedCandidates.length,
      lockedPeriodCount: lockedCandidates.length,
      unlockedPayrollPeriodCandidates: unlockedCandidates,
      lockedPayrollPeriodCandidates: lockedCandidates,
    };

    if (jsonOutput) {
      console.log(JSON.stringify(report, null, 2));
    } else {
      console.log('=== AUDIT LEGACY OVERWRITTEN ATTENDANCE (READ-ONLY) ===');
      console.log(`Scanned at                : ${report.scannedAt}`);
      console.log(`Correction requests check : ${report.scannedCorrectionRequests}`);
      console.log(`Attendances matched       : ${report.scannedAttendances}`);
      console.log(`Total suspected sessions  : ${report.totalSuspectedSessions}`);
      console.log(
        `  - Unlocked / Open period: ${report.unlockedPeriodCount} (reviewable manually by HR/Admin)`,
      );
      console.log(
        `  - LOCKED payroll period : ${report.lockedPeriodCount} (preserve accounting snapshot)`,
      );

      if (unlockedCandidates.length > 0) {
        console.log('\n--- UNLOCKED / OPEN PAYROLL PERIOD CANDIDATES ---');
        for (const item of unlockedCandidates) {
          console.log(
            `[${item.workDate}] ${item.employeeNo} ${item.fullName} | seq=${item.sequence} | fields=${item.suspectedFields.join(',')} | req=${item.correctionRequestId} (${item.correctionRequestType}/${item.correctionCurrentStatus}) | period=${item.payrollMonth}:${item.payrollPeriodStatus}`,
          );
        }
      }
      if (lockedCandidates.length > 0) {
        console.log('\n--- LOCKED PAYROLL PERIOD CANDIDATES (KEEP ACCOUNTING SNAPSHOT) ---');
        for (const item of lockedCandidates) {
          console.log(
            `[${item.workDate}] ${item.employeeNo} ${item.fullName} | seq=${item.sequence} | fields=${item.suspectedFields.join(',')} | req=${item.correctionRequestId} (${item.correctionRequestType}/${item.correctionCurrentStatus}) | period=${item.payrollMonth}:LOCKED`,
          );
        }
      }
    }
  } finally {
    await prisma.$disconnect();
  }
}

void main().catch((err) => {
  console.error('Audit script failed:', err);
  process.exit(1);
});
