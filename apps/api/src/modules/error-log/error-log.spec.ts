import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  NotFoundException,
} from '@nestjs/common';
import { describe, expect, it, vi } from 'vitest';
import { AdminOnlyGuard } from './admin-only.guard';
import { describeLog } from './error-capture.logger';
import { fingerprintOf, pathPattern } from './error-fingerprint.util';
import { describeHttpError } from './error-log.filter';
import { ErrorLogService } from './error-log.service';
import { maskData, maskStack, maskText } from './error-mask.util';

const user = { id: 'u1', email: 'a@b.test', roles: ['admin'], permissions: [] };

describe('che dữ liệu', () => {
  it('che SĐT, email, số tiền, tên người, chuỗi trong ngoặc', () => {
    const masked = maskText(
      'Nguyễn Văn Test 0901234567 test@example.com lương 12.500.000 "bí mật"',
    );
    expect(masked).not.toMatch(/Văn|0901234|test@|12\.500|bí mật/);
    expect(masked).toContain('***567');
    expect(masked).toContain('***@example.com');
  });

  it('chỉ giữ ID, mã, ngày, số nhỏ trong dữ liệu vào', () => {
    expect(
      maskData({
        password: 'x',
        phone: '0901234567',
        fullName: 'Test',
        baseSalary: 9000000,
        status: 'PENDING',
        month: '2026-12',
        page: 2,
        custom: 'chữ tự do',
      }),
    ).toEqual({
      phone: '***567',
      fullName: '[đã che]',
      baseSalary: '[đã che]',
      status: 'PENDING',
      month: '2026-12',
      page: 2,
      custom: '[đã che]',
    });
  });

  it('stack chỉ giữ các dòng gọi hàm', () => {
    expect(maskStack('Error: Test 0901234567\n    at a (x.ts:1:2)')).toBe('    at a (x.ts:1:2)');
  });
});

describe('gộp nhóm', () => {
  const base = { source: 'api', errorCode: 'HTTP_400', location: 'GET /a/:id' };

  it('thông báo khác ID, số, ngày vẫn cùng nhóm', () => {
    expect(fingerprintOf({ ...base, message: 'Ca 12 ngày 2026-12-01 "a" lỗi' })).toBe(
      fingerprintOf({ ...base, message: 'Ca 7 ngày 2026-11-30 "b" lỗi' }),
    );
    expect(pathPattern('/e/cmabcdefghij0123456789xyz?q=1')).toBe('/e/:id');
  });
});

describe('phân loại lỗi', () => {
  const req = { method: 'GET', originalUrl: '/api/v1/x', headers: {}, user };

  it('403, 409 là cảnh báo, 500 là lỗi, 400, 404 và chưa đăng nhập bị bỏ', () => {
    expect(describeHttpError(new BadRequestException(['a', 'b']), req)).toBeNull();
    expect(describeHttpError(new ForbiddenException(), req)?.level).toBe('warn');
    expect(describeHttpError(new ConflictException(), req)?.level).toBe('warn');
    expect(describeHttpError(new Error('boom'), req)?.level).toBe('error');
    expect(describeHttpError(new NotFoundException(), req)).toBeNull();
    expect(describeHttpError(new Error('boom'), { ...req, user: undefined })).toBeNull();
  });

  it('log của job và dịch vụ ngoài', () => {
    expect(describeLog('error', 'x', ['FcmPushService'])?.source).toBe('external');
    expect(describeLog('warn', 'x', ['PayslipRecalcWorker'])?.source).toBe('worker');
    expect(describeLog('warn', 'x', ['AuthService'])).toBeNull();
    expect(describeLog('error', 'x', ['at\n    at y', 'ExceptionsHandler'])).toBeNull();
  });

  it('Xem quyền không được xem log', () => {
    const context = (headers: Record<string, string>) =>
      ({ switchToHttp: () => ({ getRequest: () => ({ headers, user }) }) }) as never;
    expect(new AdminOnlyGuard().canActivate(context({}))).toBe(true);
    expect(() =>
      new AdminOnlyGuard().canActivate(context({ 'x-view-as-role': 'STAFF' })),
    ).toThrow();
  });

  it('ghi log hỏng thì bỏ qua', async () => {
    const prisma = { errorGroup: { updateMany: vi.fn().mockRejectedValue(new Error('db')) } };
    const service = new ErrorLogService(prisma as never);
    await expect(
      service.record({
        source: 'api',
        level: 'error',
        errorCode: 'E',
        message: 'm',
        location: 'l',
      }),
    ).resolves.toBeUndefined();
  });
});

describe('báo cáo gửi trễ', () => {
  const run = async (occurredAt?: Date) => {
    const prisma = {
      errorGroup: {
        updateMany: vi.fn().mockResolvedValue({ count: 0 }),
        upsert: vi.fn().mockResolvedValue({ id: 'g1' }),
      },
      errorEvent: {
        create: vi.fn().mockResolvedValue({}),
        findMany: vi.fn().mockResolvedValue([]),
      },
    };
    await new ErrorLogService(prisma as never).record({
      source: 'web',
      level: 'warn',
      errorCode: 'E',
      message: 'm',
      location: 'l',
      occurredAt,
    });
    return prisma;
  };

  it('giữ giờ lỗi thật, không kéo lùi lần gặp cuối, không mở lại lỗi xử lý sau đó', async () => {
    const at = new Date(Date.now() - 6_000_000);
    const prisma = await run(at);
    expect(prisma.errorEvent.create.mock.calls[0][0].data.occurredAt).toBe(at);
    expect(prisma.errorGroup.upsert.mock.calls[0][0].create).toMatchObject({ lastSeenAt: at });
    expect(prisma.errorGroup.upsert.mock.calls[0][0].update).not.toHaveProperty('lastSeenAt');
    expect(prisma.errorGroup.updateMany.mock.calls[0][0].where.resolvedAt).toEqual({ lt: at });
    expect(prisma.errorGroup.updateMany.mock.calls[1][0]).toEqual({
      where: { id: 'g1', lastSeenAt: { lt: at } },
      data: { lastSeenAt: at },
    });
  });

  it('không có giờ riêng thì lấy giờ ghi', async () => {
    const before = Date.now();
    const prisma = await run();
    const { occurredAt } = prisma.errorEvent.create.mock.calls[0][0].data;
    expect(occurredAt.getTime()).toBeGreaterThanOrEqual(before);
  });
});
