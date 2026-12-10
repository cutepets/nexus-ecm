import assert from 'node:assert/strict';
import { describe, it } from 'vitest';
import {
  collectDirectorEmployeeIds,
  excludeDirectorCandidates,
  isDirectorPayrollCandidate,
  normalizeDirectorLabel,
} from './director-filter';

describe('payroll director-filter', () => {
  it('chuẩn hóa bỏ dấu và ký tự đặc biệt chính xác', () => {
    assert.equal(normalizeDirectorLabel('Giám đốc'), 'giam doc');
    assert.equal(normalizeDirectorLabel('TỔNG GIÁM ĐỐC'), 'tong giam doc');
    assert.equal(normalizeDirectorLabel('GIAM_DOC'), 'giam doc');
    assert.equal(normalizeDirectorLabel('TONG_GIAM_DOC'), 'tong giam doc');
    assert.equal(normalizeDirectorLabel('SUPER_ADMIN'), 'super admin');
    assert.equal(normalizeDirectorLabel('Quản lý cửa hàng'), 'quan ly cua hang');
  });

  it('nhận diện chính xác nhân sự Giám đốc theo chức vụ, isSuperAdmin và mã vai trò', () => {
    assert.equal(isDirectorPayrollCandidate({ positionTitle: 'Giám đốc' }), true);
    assert.equal(isDirectorPayrollCandidate({ positionTitle: 'Tổng giám đốc' }), true);
    assert.equal(isDirectorPayrollCandidate({ jobTitle: 'CEO' }), true);
    assert.equal(isDirectorPayrollCandidate({ position: { title: 'Director' } }), true);
    assert.equal(isDirectorPayrollCandidate({ user: { isSuperAdmin: true, roles: [] } }), true);
    assert.equal(
      isDirectorPayrollCandidate({
        user: {
          isSuperAdmin: false,
          roles: [{ role: { code: 'GIAM_DOC', name: 'Giám đốc' } }],
        },
      }),
      true,
    );
    assert.equal(
      isDirectorPayrollCandidate({
        user: {
          isSuperAdmin: false,
          roles: [{ role: { code: 'SUPER_ADMIN', name: 'Quản trị cấp cao' } }],
        },
      }),
      true,
    );
    assert.equal(
      isDirectorPayrollCandidate({
        user: {
          isSuperAdmin: false,
          roles: [{ role: { code: 'TONG_GIAM_DOC', name: 'Tổng giám đốc' } }],
        },
      }),
      true,
    );
    assert.equal(
      isDirectorPayrollCandidate({
        user: {
          isSuperAdmin: false,
          roles: [{ role: { code: 'DIRECTOR', name: 'Director' } }],
        },
      }),
      true,
    );
  });

  it('không loại nhầm quản lý cửa hàng, nhân viên bán hàng hoặc trợ lý', () => {
    assert.equal(isDirectorPayrollCandidate({ positionTitle: 'Quản lý cửa hàng' }), false);
    assert.equal(isDirectorPayrollCandidate({ positionTitle: 'Nhân viên bán hàng' }), false);
    assert.equal(isDirectorPayrollCandidate({ positionTitle: 'Trưởng ca' }), false);
    assert.equal(isDirectorPayrollCandidate({ positionTitle: 'Kế toán' }), false);
    assert.equal(isDirectorPayrollCandidate({ positionTitle: 'Trợ lý giám đốc' }), false);
    assert.equal(
      isDirectorPayrollCandidate({
        positionTitle: 'Quản lý chi nhánh',
        user: {
          isSuperAdmin: false,
          roles: [{ role: { code: 'MANAGER', name: 'Quản lý' } }],
        },
      }),
      false,
    );
  });

  it('lọc bảng phiếu lương và danh sách chọn nhân viên bằng cả chức vụ lẫn tập ID Giám đốc', () => {
    const employees = [
      {
        id: 'emp-ceo',
        fullName: 'Nguyễn Giám Đốc',
        position: { title: 'Giám đốc' },
        user: { isSuperAdmin: true, roles: [] },
      },
      {
        id: 'emp-admin-no-title',
        fullName: 'Trần Chủ Cửa Hàng',
        position: null,
        user: {
          isSuperAdmin: false,
          roles: [{ role: { code: 'SUPER_ADMIN', name: 'Super Admin' } }],
        },
      },
      {
        id: 'emp-mgr',
        fullName: 'Lê Quản Lý',
        position: { title: 'Quản lý cửa hàng' },
        user: {
          isSuperAdmin: false,
          roles: [{ role: { code: 'MANAGER', name: 'Quản lý' } }],
        },
      },
      {
        id: 'emp-staff',
        fullName: 'Phạm Nhân Viên',
        position: { title: 'Nhân viên' },
        user: null,
      },
    ];

    const directorIds = collectDirectorEmployeeIds(employees);
    assert.equal(directorIds.has('emp-ceo'), true);
    assert.equal(directorIds.has('emp-admin-no-title'), true);
    assert.equal(directorIds.has('emp-mgr'), false);
    assert.equal(directorIds.has('emp-staff'), false);

    const visibleEmployees = excludeDirectorCandidates(employees);
    assert.deepEqual(
      visibleEmployees.map((emp) => emp.id),
      ['emp-mgr', 'emp-staff'],
    );

    const payslips = [
      { id: 'ps-1', employeeId: 'emp-ceo', positionTitle: 'Giám đốc' },
      { id: 'ps-2', employeeId: 'emp-admin-no-title', positionTitle: null },
      { id: 'ps-3', employeeId: 'emp-mgr', positionTitle: 'Quản lý cửa hàng' },
      { id: 'ps-4', employeeId: 'emp-staff', positionTitle: 'Nhân viên' },
    ];

    const visiblePayslips = excludeDirectorCandidates(payslips, directorIds);
    assert.deepEqual(
      visiblePayslips.map((ps) => ps.id),
      ['ps-3', 'ps-4'],
    );
  });
});
