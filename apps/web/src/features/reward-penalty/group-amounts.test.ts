import assert from 'node:assert/strict';
import { describe, it } from 'vitest';
import { describeGroupAmounts, groupAmounts, pickNewEmployeeIds } from './group-amounts';

describe('groupAmounts', () => {
  it('Chia đều: số nhập là tổng, chia đồng nguyên', () => {
    const result = groupAmounts(['a', 'b', 'c'], 300_000, 'split');
    assert.deepEqual(
      [...result!.entries()],
      [
        ['a', '100000'],
        ['b', '100000'],
        ['c', '100000'],
      ],
    );
  });

  it('Chia đều: dư 1đ lần lượt theo thứ tự chọn, tổng đúng bằng số nhập', () => {
    const result = groupAmounts(['c', 'a', 'b'], 100_000, 'split')!;
    assert.deepEqual(
      [...result.entries()],
      [
        ['c', '33334'],
        ['a', '33333'],
        ['b', '33333'],
      ],
    );
    const result2 = groupAmounts(['x', 'y', 'z', 'w'], 10, 'split')!;
    assert.deepEqual([...result2.values()], ['3', '3', '2', '2']);
    const sum = [...result2.values()].reduce((s, v) => s + Number(v), 0);
    assert.equal(sum, 10);
  });

  it('Hàng loạt: mỗi người nhận đúng mức nhập', () => {
    const result = groupAmounts(['a', 'b'], 100_000, 'bulk')!;
    assert.deepEqual([...result.values()], ['100000', '100000']);
  });

  it('bỏ trùng khóa, giữ thứ tự chọn đầu tiên', () => {
    const result = groupAmounts(['a', 'b', 'a'], 5, 'split')!;
    assert.deepEqual(
      [...result.entries()],
      [
        ['a', '3'],
        ['b', '2'],
      ],
    );
  });

  it('không hợp lệ trả null', () => {
    assert.equal(groupAmounts([], 100, 'bulk'), null);
    assert.equal(groupAmounts(['a'], 0, 'bulk'), null);
    assert.equal(groupAmounts(['a'], 1.5, 'bulk'), null);
    assert.equal(groupAmounts(['a', 'b', 'c'], 2, 'split'), null);
  });
});

describe('pickNewEmployeeIds', () => {
  it('giữ thứ tự tích, bỏ trùng và bỏ NV đã có dòng', () => {
    assert.deepEqual(pickNewEmployeeIds(['e3', 'e1', 'e3', 'e2', ''], ['e1']), ['e3', 'e2']);
  });
});

describe('describeGroupAmounts', () => {
  const fmt = (value: number) => `${value}đ`;

  it('Chia đều 100k cho 5 người: mỗi người 20k', () => {
    assert.equal(
      describeGroupAmounts(5, 100_000, 'split', fmt),
      'Chia 100000đ cho 5 NV: 20000đ × 5',
    );
  });

  it('Chia đều có dư: nêu rõ ai nhận thêm 1đ', () => {
    assert.equal(
      describeGroupAmounts(3, 100_000, 'split', fmt),
      'Chia 100000đ cho 3 NV: 33334đ × 1, 33333đ × 2',
    );
  });

  it('Từng người: mỗi người nhận đủ số nhập', () => {
    assert.equal(
      describeGroupAmounts(4, 50_000, 'bulk', fmt),
      'Mỗi NV 50000đ · tổng 200000đ cho 4 NV',
    );
  });

  it('Chưa có NV hoặc số tiền không hợp lệ thì không mô tả; tổng quá nhỏ thì cảnh báo', () => {
    assert.equal(describeGroupAmounts(0, 100, 'split', fmt), null);
    assert.equal(describeGroupAmounts(2, 0, 'bulk', fmt), null);
    assert.equal(describeGroupAmounts(5, 3, 'split', fmt), 'Tổng phải từ 5đ để mỗi NV ít nhất 1đ');
  });
});
