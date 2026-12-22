/**
 * Tích / bỏ tích nhân viên trong ô chọn của phiếu, giữ thứ tự tích.
 * `isStale`: danh sách còn là của từ khóa trước nên không đổi gì.
 * Người đã tích ở lần tìm trước vẫn được giữ.
 */
export function toggleEmployeePicks(
  pickedIds: string[],
  employeeIds: string[],
  isStale: boolean,
): string[] {
  if (isStale || employeeIds.length === 0) return pickedIds;
  return employeeIds.every((id) => pickedIds.includes(id))
    ? pickedIds.filter((id) => !employeeIds.includes(id))
    : [...pickedIds, ...employeeIds.filter((id) => !pickedIds.includes(id))];
}
