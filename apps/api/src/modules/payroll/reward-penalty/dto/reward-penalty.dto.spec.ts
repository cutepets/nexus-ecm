import 'reflect-metadata';
import { plainToInstance } from 'class-transformer';
import { validate } from 'class-validator';
import {
  CreateRewardPenaltySlipDto,
  CreateRewardPenaltyUploadDto,
  ListRewardPenaltySlipsQueryDto,
  ReturnRewardPenaltySlipDto,
  RewardPenaltySummaryQueryDto,
  computeRewardPenaltyDisplayStatus,
} from './index';

describe('RewardPenalty DTOs & helpers', () => {
  it('transforms and validates ListRewardPenaltySlipsQueryDto', async () => {
    const dto = plainToInstance(ListRewardPenaltySlipsQueryDto, {
      payrollMonth: '2026-12',
      type: 'WORK_PENALTY',
      handling: 'PAYROLL_ADJUSTMENT',
      status: 'APPROVED',
      displayStatus: 'PENDING_COLLECTION',
      page: '2',
      pageSize: '50',
    });
    const errors = await validate(dto);
    expect(errors).toHaveLength(0);
    expect(dto.page).toBe(2);
    expect(dto.pageSize).toBe(50);
  });

  it('rejects invalid payrollMonth format on summary query', async () => {
    const dto = plainToInstance(RewardPenaltySummaryQueryDto, {
      payrollMonth: '2026-13',
    });
    const errors = await validate(dto);
    expect(errors.length).toBeGreaterThan(0);
  });

  it('validates CreateRewardPenaltySlipDto with multiple lines and up to 5 attachments', async () => {
    const dto = plainToInstance(CreateRewardPenaltySlipDto, {
      branchId: 'br_1',
      occurredAt: '2026-12-04T09:30:00+07:00',
      payrollMonth: '2026-12',
      type: 'DAMAGE_SHIP_COMPENSATION',
      handling: 'CASH_SETTLEMENT',
      reason: 'Giao nhầm đơn',
      lines: [
        { employeeId: 'emp_1', amount: 150000 },
        { employeeId: 'emp_2', amount: 50000, handling: 'PAYROLL_ADJUSTMENT', note: 'Trừ lương' },
      ],
      attachments: [
        {
          storageKey: 'payroll/reward-penalty/a.jpg',
          fileName: 'a.jpg',
          mimeType: 'image/jpeg',
          sizeBytes: 1024,
        },
      ],
    });
    const errors = await validate(dto);
    expect(errors).toHaveLength(0);
  });

  it('rejects > 5 attachments, > 5 MB file, non-positive amount, and invalid MIME type', async () => {
    const attachment = {
      storageKey: 'payroll/reward-penalty/a.jpg',
      fileName: 'a.jpg',
      mimeType: 'image/jpeg',
      sizeBytes: 1024,
    };
    const slipDto = plainToInstance(CreateRewardPenaltySlipDto, {
      branchId: 'br_1',
      occurredAt: '2026-12-04T09:30:00+07:00',
      payrollMonth: '2026-12',
      type: 'WORK_PENALTY',
      handling: 'PAYROLL_ADJUSTMENT',
      reason: 'Test',
      lines: [{ employeeId: 'emp_1', amount: 0 }],
      attachments: [attachment, attachment, attachment, attachment, attachment, attachment],
    });
    const slipErrors = await validate(slipDto);
    expect(slipErrors.some((e) => e.property === 'lines')).toBe(true);
    expect(slipErrors.some((e) => e.property === 'attachments')).toBe(true);

    const uploadDto = plainToInstance(CreateRewardPenaltyUploadDto, {
      fileName: 'bad.pdf',
      mimeType: 'application/pdf',
      sizeBytes: 5 * 1024 * 1024 + 1,
    });
    const uploadErrors = await validate(uploadDto);
    expect(uploadErrors.some((e) => e.property === 'mimeType')).toBe(true);
    expect(uploadErrors.some((e) => e.property === 'sizeBytes')).toBe(true);
  });

  it('requires reason >= 3 chars on ReturnRewardPenaltySlipDto', async () => {
    const dto = plainToInstance(ReturnRewardPenaltySlipDto, { reason: 'ab' });
    const errors = await validate(dto);
    expect(errors.length).toBeGreaterThan(0);
  });

  it('computes derived displayStatus accurately from slip status and lines', () => {
    expect(computeRewardPenaltyDisplayStatus('DRAFT', [])).toBe('DRAFT');
    expect(computeRewardPenaltyDisplayStatus('PENDING_REVIEW', [])).toBe('PENDING_REVIEW');
    expect(computeRewardPenaltyDisplayStatus('CANCELED', [])).toBe('CANCELED');
    expect(
      computeRewardPenaltyDisplayStatus('APPROVED', [
        { effectiveHandling: 'CASH_SETTLEMENT', settlementStatus: 'PENDING_COLLECTION' },
        { effectiveHandling: 'CASH_SETTLEMENT', settlementStatus: 'SETTLED' },
      ]),
    ).toBe('PENDING_COLLECTION');
    expect(
      computeRewardPenaltyDisplayStatus('APPROVED', [
        { effectiveHandling: 'CASH_SETTLEMENT', settlementStatus: 'SETTLED' },
        { effectiveHandling: 'WAIVED', settlementStatus: 'NONE' },
      ]),
    ).toBe('SETTLED');
    expect(
      computeRewardPenaltyDisplayStatus('APPROVED', [
        { effectiveHandling: 'PAYROLL_ADJUSTMENT', settlementStatus: 'NONE' },
      ]),
    ).toBe('APPROVED');
  });
});
