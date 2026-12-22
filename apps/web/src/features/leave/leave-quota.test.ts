import { describe, expect, it } from 'vitest';
import { getLeaveQuotaView } from './leave-quota';

const annual = { defaultQuota: 12 };

describe('getLeaveQuotaView', () => {
  it('trả số dư thật, kể cả khi đã hết phép', () => {
    expect(getLeaveQuotaView(annual, { remaining: 20, allocated: 22 }, false)).toEqual({
      remaining: 20,
      allocated: 22,
      missingText: null,
    });
    expect(getLeaveQuotaView(annual, { remaining: 0, allocated: 5 }, false).remaining).toBe(0);
  });

  it('không có số dư thì báo chưa có, không dùng hạn mức mặc định', () => {
    expect(getLeaveQuotaView(annual, undefined, false)).toEqual({
      remaining: null,
      allocated: null,
      missingText: 'chưa có số dư',
    });
  });

  it('đang tải thì báo đang tải, không dùng hạn mức mặc định', () => {
    expect(getLeaveQuotaView(annual, undefined, true)).toEqual({
      remaining: null,
      allocated: null,
      missingText: 'đang tải số dư',
    });
  });

  it('loại phép không có hạn mức thì không hiện số dư', () => {
    expect(getLeaveQuotaView({ defaultQuota: 0 }, undefined, false).missingText).toBeNull();
    expect(getLeaveQuotaView(undefined, undefined, true).missingText).toBeNull();
  });
});
