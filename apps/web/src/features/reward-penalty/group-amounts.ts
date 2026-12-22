export type GroupAmountMode = 'split' | 'bulk';

/**
 * Tính số tiền cho nhóm dòng đã chọn (theo thứ tự chọn, bỏ trùng).
 * - split (Chia đều): `amount` là tổng; chia đồng nguyên, dư 1đ cộng lần lượt cho người chọn trước.
 * - bulk (Hàng loạt): mỗi người nhận đúng `amount`.
 * Trả về null nếu không hợp lệ (không ai được chọn, số tiền không nguyên dương, hoặc chia ra 0đ).
 */
export function groupAmounts(
  keys: string[],
  amount: number,
  mode: GroupAmountMode,
): Map<string, string> | null {
  const selected = [...new Set(keys)];
  const split = mode === 'split';
  if (!selected.length || !Number.isSafeInteger(amount) || amount < (split ? selected.length : 1)) {
    return null;
  }
  const base = split ? Math.floor(amount / selected.length) : amount;
  const remainder = split ? amount % selected.length : 0;
  return new Map(selected.map((key, index) => [key, String(base + (index < remainder ? 1 : 0))]));
}

/** Lọc danh sách NV vừa tích: giữ thứ tự tích, bỏ trùng và bỏ NV đã có dòng trong phiếu. */
export function pickNewEmployeeIds(pickedIds: string[], existingIds: Iterable<string>): string[] {
  const seen = new Set(existingIds);
  const result: string[] = [];
  for (const id of pickedIds) {
    if (!id || seen.has(id)) continue;
    seen.add(id);
    result.push(id);
  }
  return result;
}

/**
 * Mô tả cách chia để hiện cạnh ô số tiền, vd "Chia 100.000đ cho 3 NV: 33.334đ × 1, 33.333đ × 2".
 * Trả về null nếu chưa đủ dữ kiện hoặc số tiền không hợp lệ.
 */
export function describeGroupAmounts(
  count: number,
  amount: number,
  mode: GroupAmountMode,
  formatVnd: (value: number) => string,
): string | null {
  if (count <= 0 || !Number.isSafeInteger(amount) || amount <= 0) return null;
  if (mode === 'bulk') {
    return `Mỗi NV ${formatVnd(amount)} · tổng ${formatVnd(amount * count)} cho ${count} NV`;
  }
  if (amount < count) return `Tổng phải từ ${formatVnd(count)} để mỗi NV ít nhất 1đ`;
  const base = Math.floor(amount / count);
  const remainder = amount % count;
  const parts =
    remainder === 0
      ? `${formatVnd(base)} × ${count}`
      : `${formatVnd(base + 1)} × ${remainder}, ${formatVnd(base)} × ${count - remainder}`;
  return `Chia ${formatVnd(amount)} cho ${count} NV: ${parts}`;
}
