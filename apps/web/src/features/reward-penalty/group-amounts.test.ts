import assert from 'node:assert/strict';
import { describe, it } from 'vitest';
import { groupAmounts, pickNewEmployeeIds } from './group-amounts';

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
