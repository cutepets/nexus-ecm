import { afterEach, describe, expect, it, vi } from 'vitest';
import { formatWorkApprovalCode } from '@nexus/shared';
import { copyTextToClipboard } from '@/components/shared/copy-code';
import { canEditApprovalReason } from '@/features/approvals/work-approval-edit-api';
import type { AuthUser } from '@nexus/shared';

const user = (permissions: string[], scope?: 'ALL' | 'BRANCH' | 'SELF'): AuthUser =>
  ({
    id: 'u',
    email: 'u@demo.local',
    roles: ['manager'],
    permissions,
    permissionScopes: scope ? { 'work-approval:edit-reason': scope } : {},
  }) as unknown as AuthUser;

describe('Item 1023 — quyền sửa lý do (UI)', () => {
  it('allows ALL/BRANCH scope and super admin, blocks SELF/missing grant', () => {
    expect(canEditApprovalReason(user(['work-approval:edit-reason'], 'ALL'))).toBe(true);
    expect(canEditApprovalReason(user(['work-approval:edit-reason'], 'BRANCH'))).toBe(true);
    expect(canEditApprovalReason(user(['work-approval:edit-reason'], 'SELF'))).toBe(false);
    expect(
      canEditApprovalReason(user(['leave:update', 'attendance-correction:update'], 'ALL')),
    ).toBe(false);
    expect(canEditApprovalReason(null)).toBe(false);
    expect(canEditApprovalReason({ ...user([]), isSuperAdmin: true } as AuthUser)).toBe(true);
  });
});

describe('Item 1023 — mã ngắn và sao chép', () => {
  afterEach(() => vi.unstubAllGlobals());

  it('formats short code per source and keeps leading zeros', () => {
    expect(formatWorkApprovalCode('LEAVE', 'cmabc00000123')).toBe('NP-00000123');
    expect(formatWorkApprovalCode('CORRECTION', 'cmabc0a1b2c3d')).toBe('DC-0A1B2C3D');
    expect(formatWorkApprovalCode('ATTENDANCE', 'cmabc0a1b2c3d', 10)).toBe('CC-BC0A1B2C3D');
  });

  it('copies the exact code string (no trim, leading zeros kept)', async () => {
    const writeText = vi.fn(async () => undefined);
    vi.stubGlobal('navigator', { clipboard: { writeText } });
    vi.stubGlobal('window', { isSecureContext: true });
    expect(await copyTextToClipboard('NP-00000123')).toBe(true);
    expect(writeText).toHaveBeenCalledWith('NP-00000123');
    expect(await copyTextToClipboard('')).toBe(false);
  });
});
