import { describe, expect, it } from 'vitest';
import { toggleEmployeePicks } from './employee-picks';

describe('toggleEmployeePicks', () => {
  it('đang tìm: Chọn tất cả không tích người của kết quả cũ', () => {
    expect(toggleEmployeePicks([], ['cu-1', 'cu-2'], true)).toEqual([]);
  });

  it('đang tìm: tích hoặc bỏ tích từng người đều không đổi gì', () => {
    expect(toggleEmployeePicks(['a'], ['cu-1'], true)).toEqual(['a']);
    expect(toggleEmployeePicks(['a'], ['a'], true)).toEqual(['a']);
  });

  it('tìm xong: thêm người mới, giữ người đã tích ở lần tìm trước', () => {
    expect(toggleEmployeePicks(['a'], ['b', 'c'], false)).toEqual(['a', 'b', 'c']);
    expect(toggleEmployeePicks(['a', 'b'], ['b', 'c'], false)).toEqual(['a', 'b', 'c']);
  });

  it('tìm xong: bấm lại thì bỏ tích đúng những người đang hiện', () => {
    expect(toggleEmployeePicks(['a', 'b', 'c'], ['b', 'c'], false)).toEqual(['a']);
    expect(toggleEmployeePicks(['a', 'b'], ['a'], false)).toEqual(['b']);
  });
});
