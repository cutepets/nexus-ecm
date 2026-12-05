import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  computePayslipLineItemsPreview,
  resolveApprovedRewardPenaltyTotals,
  resolvePayslipLineItems,
  type PayslipPreviewBase,
} from "./payslip-line-items-draft";

function buildBaseFromOrcContract(previousDebt: number): PayslipPreviewBase {
  const salaryByWorkUnits = 9_000_000;
  const otherBonus = 100_000;
  const totalBonus = 1_000_000;
  const grossTotal = salaryByWorkUnits + totalBonus; // 10_000_000

  const baseOtherPenalties = 200_000;
  const otherDeduction = 100_000;
  const advanceDeduction = 200_000;

  // Carbon Orc GĐ3 contract:
  // previousDebt < 0 => Nợ kỳ trước (trị tuyệt đối vào totalDeductions, giảm netPay)
  // previousDebt > 0 => Dư kỳ trước (KHÔNG vào totalDeductions, cộng thêm vào netPay)
  const previousDebtDeduction =
    previousDebt < 0 ? Math.abs(previousDebt) : 0;
  const previousCreditCarryover = previousDebt > 0 ? previousDebt : 0;

  const totalDeductions =
    baseOtherPenalties +
    otherDeduction +
    advanceDeduction +
    previousDebtDeduction;
  const netPay = grossTotal - totalDeductions + previousCreditCarryover;

  return {
    salaryByWorkUnits,
    totalBonus,
    otherBonus,
    grossTotal,
    totalDeductions,
    otherDeduction,
    advanceDeduction,
    previousDebt,
    previousBalance: previousDebt,
    netPay,
  };
}

describe("computePayslipLineItemsPreview — quy ước dấu Nợ/Dư kỳ trước (GĐ3)", () => {
  it("previousDebt = -652000 (Nợ kỳ trước): khấu trừ vào totalDeductions và giảm netPay", () => {
    const base = buildBaseFromOrcContract(-652_000);

    // Không chỉnh sửa nháp
    const unchanged = computePayslipLineItemsPreview(base, {
      otherBonus: 100_000,
      otherDeduction: 100_000,
      advanceDeduction: 200_000,
    });
    assert.equal(unchanged.totalDeductions, 1_152_000);
    assert.equal(unchanged.netPay, 8_848_000);

    // Có chỉnh sửa nháp (+500.000 thưởng khác, +50.000 phạt khác, +100.000 tạm ứng)
    const edited = computePayslipLineItemsPreview(base, {
      otherBonus: 600_000,
      otherDeduction: 150_000,
      advanceDeduction: 300_000,
    });
    assert.equal(edited.grossTotal, 10_500_000);
    assert.equal(edited.totalDeductions, 1_302_000);
    assert.equal(edited.netPay, 9_198_000);
  });

  it("previousDebt = 0: trung tính, netPay = grossTotal - totalDeductions", () => {
    const base = buildBaseFromOrcContract(0);

    const unchanged = computePayslipLineItemsPreview(base, {
      otherBonus: 100_000,
      otherDeduction: 100_000,
      advanceDeduction: 200_000,
    });
    assert.equal(unchanged.totalDeductions, 500_000);
    assert.equal(unchanged.netPay, 9_500_000);

    const edited = computePayslipLineItemsPreview(base, {
      otherBonus: 600_000,
      otherDeduction: 150_000,
      advanceDeduction: 300_000,
    });
    assert.equal(edited.grossTotal, 10_500_000);
    assert.equal(edited.totalDeductions, 650_000);
    assert.equal(edited.netPay, 9_850_000);
  });

  it("previousDebt = +450000 (Dư kỳ trước): KHÔNG cộng/trừ vào totalDeductions, cộng thêm vào netPay", () => {
    const base = buildBaseFromOrcContract(450_000);

    const unchanged = computePayslipLineItemsPreview(base, {
      otherBonus: 100_000,
      otherDeduction: 100_000,
      advanceDeduction: 200_000,
    });
    assert.equal(unchanged.totalDeductions, 500_000);
    assert.equal(unchanged.netPay, 9_950_000);

    const edited = computePayslipLineItemsPreview(base, {
      otherBonus: 600_000,
      otherDeduction: 150_000,
      advanceDeduction: 300_000,
    });
    assert.equal(edited.grossTotal, 10_500_000);
    assert.equal(edited.totalDeductions, 650_000);
    assert.equal(edited.netPay, 10_300_000);
  });

  it("hỗ trợ alias previousBalance = +450000 khi previousDebt không truyền", () => {
    const base = buildBaseFromOrcContract(450_000);
    const baseWithAliasOnly: PayslipPreviewBase = {
      ...base,
      previousDebt: undefined,
      previousBalance: 450_000,
    };

    const edited = computePayslipLineItemsPreview(baseWithAliasOnly, {
      otherBonus: 300_000,
      otherDeduction: 100_000,
      advanceDeduction: 200_000,
    });
    assert.equal(edited.grossTotal, 10_200_000);
    assert.equal(edited.totalDeductions, 500_000);
    assert.equal(edited.netPay, 10_150_000);
  });
});

describe("GĐ2 Thưởng/Phạt đã duyệt + dòng nhập tay (Item 80)", () => {
  it("resolvePayslipLineItems không tạo dòng legacy giả cho phần GĐ2 đã duyệt", () => {
    const resolved = resolvePayslipLineItems({
      id: "ps-1",
      otherBonus: 200_000,
      otherDeduction: 80_000,
      advanceDeduction: 0,
      otherBonusItems: [],
      otherPenaltyItems: [],
      salaryAdvanceItems: [],
      rewardPenalties: [
        { category: "OTHER_BONUS", amount: 200_000 },
        { category: "OTHER_DEDUCTION", amount: 80_000 },
      ],
    });
    assert.deepEqual(resolved.otherBonusItems, []);
    assert.deepEqual(resolved.otherDeductionItems, []);

    const approved = resolveApprovedRewardPenaltyTotals(
      {
        id: "ps-1",
        otherBonus: 200_000,
        otherDeduction: 80_000,
        advanceDeduction: 0,
        otherBonusItems: [],
        otherPenaltyItems: [],
        rewardPenalties: [
          { category: "OTHER_BONUS", amount: 200_000 },
          { category: "OTHER_DEDUCTION", amount: 80_000 },
        ],
      },
      resolved,
    );
    assert.equal(approved.otherBonus, 200_000);
    assert.equal(approved.otherDeduction, 80_000);
  });

  it("tách đúng phần GĐ2 + dòng nhập tay và giữ nguyên phần GĐ2 khi tính preview Thực nhận", () => {
    const source = {
      id: "ps-2",
      otherBonus: 350_000,
      otherDeduction: 120_000,
      advanceDeduction: 0,
      otherBonusItems: [{ id: "ob-1", reason: "Hỗ trợ kiểm kho", amount: 150_000 }],
      otherPenaltyItems: [{ id: "od-1", reason: "Hỏng dụng cụ", amount: 40_000 }],
      rewardPenalties: [
        { category: "OTHER_BONUS", amount: 200_000 },
        { category: "OTHER_DEDUCTION", amount: 80_000 },
      ],
    };
    const resolved = resolvePayslipLineItems(source);
    const approved = resolveApprovedRewardPenaltyTotals(source, resolved);
    assert.equal(approved.otherBonus, 200_000);
    assert.equal(approved.otherDeduction, 80_000);

    const base: PayslipPreviewBase = {
      salaryByWorkUnits: 9_000_000,
      totalBonus: 350_000,
      otherBonus: 350_000,
      grossTotal: 9_350_000,
      totalDeductions: 120_000,
      otherDeduction: 120_000,
      advanceDeduction: 0,
      previousDebt: 0,
      netPay: 9_230_000,
    };

    // Chưa sửa dòng nhập tay => Thực nhận khớp 100% netPay hiện tại
    const unchanged = computePayslipLineItemsPreview(base, {
      otherBonus: 150_000,
      otherDeduction: 40_000,
      advanceDeduction: 0,
      approvedOtherBonus: approved.otherBonus,
      approvedOtherDeduction: approved.otherDeduction,
    });
    assert.equal(unchanged.otherBonus, 350_000);
    assert.equal(unchanged.otherDeduction, 120_000);
    assert.equal(unchanged.netPay, 9_230_000);

    // Sửa dòng nhập tay: thưởng +50k (150k -> 200k), xóa hết phạt nhập tay (40k -> 0)
    // => phần GĐ2 (200k thưởng, 80k phạt) vẫn được bảo toàn
    const edited = computePayslipLineItemsPreview(base, {
      otherBonus: 200_000,
      otherDeduction: 0,
      advanceDeduction: 0,
      approvedOtherBonus: approved.otherBonus,
      approvedOtherDeduction: approved.otherDeduction,
    });
    assert.equal(edited.otherBonus, 400_000);
    assert.equal(edited.otherDeduction, 80_000);
    assert.equal(edited.grossTotal, 9_400_000);
    assert.equal(edited.totalDeductions, 80_000);
    assert.equal(edited.netPay, 9_320_000);
  });
});
