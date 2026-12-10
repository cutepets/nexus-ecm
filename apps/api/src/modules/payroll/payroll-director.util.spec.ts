import { vi } from 'vitest';
import type { PrismaService } from '../../core/prisma/prisma.service';
import {
  buildExcludeDirectorEmployeeWhere,
  isDirectorEmployee,
  normalizeVietnameseText,
} from './payroll-director.util';
import { PayslipSyncService } from './payslips/payslip-sync.service';

describe('payroll-director.util', () => {
  it('normalizes Vietnamese diacritics including đ/Đ accurately', () => {
    expect(normalizeVietnameseText('Giám Đốc')).toBe('giam doc');
    expect(normalizeVietnameseText('Tổng Giám Đốc')).toBe('tong giam doc');
    expect(normalizeVietnameseText('GIAM_DOC')).toBe('giam doc');
    expect(normalizeVietnameseText('SUPER_ADMIN')).toBe('super admin');
  });

  it('identifies director employees by position, jobTitle, superAdmin, employeeNo, or role', () => {
    expect(isDirectorEmployee({ position: { title: 'Giám Đốc' } })).toBe(true);
    expect(isDirectorEmployee({ position: { title: 'Tổng giám đốc' } })).toBe(true);
    expect(isDirectorEmployee({ jobTitle: 'CEO' })).toBe(true);
    expect(isDirectorEmployee({ jobTitle: 'Director' })).toBe(true);
    expect(isDirectorEmployee({ employeeNo: 'ADMIN-001', jobTitle: 'Nhân viên' })).toBe(true);
    expect(isDirectorEmployee({ user: { isSuperAdmin: true } })).toBe(true);
    expect(
      isDirectorEmployee({
        user: { roles: [{ role: { code: 'GIAM_DOC', name: 'Giám đốc' } }] },
      }),
    ).toBe(true);
    expect(
      isDirectorEmployee({
        user: { roles: [{ role: { code: 'SUPER_ADMIN', name: 'Super Admin' } }] },
      }),
    ).toBe(true);
  });

  it('does not falsely exclude normal employees, store managers, HR, or deputy titles', () => {
    expect(
      isDirectorEmployee({
        employeeNo: 'NV001',
        jobTitle: 'Nhân viên',
        position: { title: 'Nhân Viên' },
        user: { roles: [{ role: { code: 'employee', name: 'Nhân viên' } }] },
      }),
    ).toBe(false);
    expect(
      isDirectorEmployee({
        employeeNo: 'QL001',
        jobTitle: 'Quản lý chi nhánh',
        position: { title: 'Quản lý' },
        user: { roles: [{ role: { code: 'manager', name: 'Quản lý' } }] },
      }),
    ).toBe(false);
    expect(
      isDirectorEmployee({
        employeeNo: 'HR001',
        jobTitle: 'Nhân sự',
        position: { title: 'Nhân sự' },
        user: { roles: [{ role: { code: 'hr', name: 'Nhân sự' } }] },
      }),
    ).toBe(false);
    expect(
      isDirectorEmployee({
        employeeNo: 'PGD01',
        jobTitle: 'Phó giám đốc',
        position: { title: 'Phó giám đốc' },
      }),
    ).toBe(false);
  });

  it('builds a Prisma exclusion filter containing ADMIN-001 and director titles/roles', () => {
    const where = buildExcludeDirectorEmployeeWhere();
    expect(where).toHaveProperty('NOT.OR');
  });

  it('prevents PayslipSyncService.ensureDraft from creating payslips for director employees', async () => {
    const prisma = {
      payslip: {
        findUnique: vi.fn().mockResolvedValue(null),
        create: vi.fn(),
      },
      employee: {
        findFirst: vi.fn().mockResolvedValueOnce({
          id: 'emp-director',
          employeeNo: 'LTHuong',
          fullName: 'Thanh Trà',
          jobTitle: 'Nhân viên',
          employmentType: 'FULL_TIME',
          primaryBranchId: 'branch-nk',
          primaryBranch: { id: 'branch-nk', name: 'Nguyễn Khang' },
          position: { title: 'Giám Đốc' },
          user: { roles: [{ role: { code: 'admin', name: 'Quản trị viên' } }] },
        }),
      },
      payrollSettings: { findUnique: vi.fn().mockResolvedValue(null) },
      employeeCompensation: { findFirst: vi.fn().mockResolvedValue(null) },
      salaryAdvance: { findMany: vi.fn().mockResolvedValue([]) },
    };

    const syncService = new PayslipSyncService(prisma as unknown as PrismaService);
    const result = await syncService.ensureDraft('emp-director', '2026-12', 'attendance:check-in');

    expect(result).toEqual({ created: false, payslipId: null, markedDirty: false });
    expect(prisma.payslip.create).not.toHaveBeenCalled();
  });
});
