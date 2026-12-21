import { describe, expect, it, vi } from 'vitest';
import type { AuditService } from '../../core/audit/audit.service';
import type { NotificationService } from '../../core/notification/notification.service';
import type { PrismaService } from '../../core/prisma/prisma.service';
import type { StorageService } from '../../core/storage/storage.service';
import { AttendanceService, formatWorkApprovalCode } from './attendance.service';
import type { FaceService } from './face.service';
import type { ScheduleResolverService } from './schedule-resolver.service';
import type { WorkRosterService } from './work-roster.service';

/** Fake DB: trả các đuôi bị trùng trong `ids` của bảng tương ứng (mô phỏng GROUP BY HAVING count > 1). */
function makeService(tableIds: Record<string, string[]>, fail = false) {
  const queryRaw = vi.fn(
    async (strings: TemplateStringsArray, length: number, _len2: number, tails: string[]) => {
      const sql = strings.join('?');
      if (fail) throw new Error('db down');
      const table = /FROM "([a-z_]+)"/.exec(sql)?.[1] ?? '';
      const counts = new Map<string, number>();
      for (const id of tableIds[table] ?? []) {
        const tail = id.slice(-length);
        if (tails.includes(tail)) counts.set(tail, (counts.get(tail) ?? 0) + 1);
      }
      return [...counts].filter(([, n]) => n > 1).map(([tail]) => ({ tail }));
    },
  );
  const service = new AttendanceService(
    { $queryRaw: queryRaw } as unknown as PrismaService,
    {} as StorageService,
    {} as AuditService,
    {} as FaceService,
    {} as ScheduleResolverService,
    {} as WorkRosterService,
    {} as NotificationService,
  );
  return { service, queryRaw };
}

describe('Item 1023 — mã ngắn phiếu xin duyệt', () => {
  it('formats prefix by source, uppercase tail, keeps leading zeros', () => {
    expect(formatWorkApprovalCode('ATTENDANCE', 'cmabcdef0012ab0034')).toBe('CC-12AB0034');
    expect(formatWorkApprovalCode('CORRECTION', 'cm00000001')).toBe('DC-00000001');
    expect(formatWorkApprovalCode('LEAVE', 'cmxyz0099zz11')).toBe('NP-0099ZZ11');
  });

  it('is stable for the same id and differs across sources', () => {
    const id = 'clx9k2m3n4p5q6r7s8';
    expect(formatWorkApprovalCode('LEAVE', id)).toBe(formatWorkApprovalCode('LEAVE', id));
    expect(formatWorkApprovalCode('LEAVE', id)).not.toBe(formatWorkApprovalCode('CORRECTION', id));
  });

  it('uses 8-char tail when unique and extends only colliding ids', async () => {
    const a = 'aaaa11111111zzzzzzzz';
    const b = 'bbbb22222222zzzzzzzz'; // same last 8 as a, differs at 10
    const c = 'cccc33333333qqqqqqqq';
    const { service } = makeService({ leave_requests: [a, b, c] });
    const items = await service.attachWorkApprovalCodes([
      { id: a, source: 'LEAVE' as const, code: undefined as string | undefined },
      { id: c, source: 'LEAVE' as const, code: undefined as string | undefined },
    ]);
    expect(items[1].code).toBe('NP-QQQQQQQQ');
    expect(items[0].code).toBe(`NP-${a.slice(-10).toUpperCase()}`);
    expect(items[0].code).not.toBe(formatWorkApprovalCode('LEAVE', b, 10));
  });

  it('checks collisions per source table', async () => {
    const id = 'xxxx11111111abcdefgh';
    const { service, queryRaw } = makeService({
      attendances: [id],
      attendance_correction_requests: ['yyyy22222222abcdefgh'],
    });
    const [att] = await service.attachWorkApprovalCodes([
      { id, source: 'ATTENDANCE' as const, code: undefined as string | undefined },
    ]);
    expect(att.code).toBe('CC-ABCDEFGH');
    expect(queryRaw.mock.calls[0][0].join('?')).toContain('"attendances"');
  });

  it('falls back to default code when DB check fails', async () => {
    const { service } = makeService({}, true);
    const [item] = await service.attachWorkApprovalCodes([
      {
        id: 'cm0000000000000001',
        source: 'CORRECTION' as const,
        code: undefined as string | undefined,
      },
    ]);
    expect(item.code).toBe('DC-00000001');
  });
});
