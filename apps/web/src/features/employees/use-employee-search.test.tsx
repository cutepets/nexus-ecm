import { renderToStaticMarkup } from 'react-dom/server';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const state = vi.hoisted(() => ({
  debounced: '',
  query: { data: undefined, isError: false, isFetching: false, isPlaceholderData: false },
}));

vi.mock('@/lib/use-debounced-value', () => ({ useDebouncedValue: () => state.debounced }));
vi.mock('./api', () => ({ useEmployees: () => state.query }));

import { useEmployeeSearch } from './use-employee-search';

let result: ReturnType<typeof useEmployeeSearch>;

function Probe({ term, enabled }: { term: string; enabled: boolean }) {
  result = useEmployeeSearch(term, enabled);
  return null;
}

function search(term: string, enabled = true) {
  renderToStaticMarkup(<Probe term={term} enabled={enabled} />);
  return result;
}

describe('useEmployeeSearch: kết quả cũ', () => {
  beforeEach(() => {
    state.debounced = 'an';
    state.query = { ...state.query, isFetching: false, isPlaceholderData: false };
  });

  it('là cũ khi từ khóa vừa gõ chưa được gửi đi', () => {
    expect(search('bình').isStale).toBe(true);
  });

  it('là cũ khi đang giữ tạm kết quả của từ khóa trước', () => {
    state.query = { ...state.query, isFetching: true, isPlaceholderData: true };
    expect(search('an').isStale).toBe(true);
  });

  it('vẫn chọn được khi chỉ tải lại nền cùng từ khóa', () => {
    state.query = { ...state.query, isFetching: true };
    expect(search('an').isStale).toBe(false);
  });

  it('không tính là cũ khi ô chọn đang tắt', () => {
    expect(search('bình', false).isStale).toBe(false);
  });
});
