import { ChevronLeft, ChevronRight } from 'lucide-react';
import { Button } from '@/components/ui/button';

/** Nút chuyển trang cho danh sách dạng thẻ trên điện thoại. */
export function ListPager({
  page,
  pageSize,
  total,
  totalPages,
  onPageChange,
}: {
  page: number;
  pageSize: number;
  total: number;
  totalPages: number;
  onPageChange: (page: number) => void;
}) {
  if (total === 0) return null;
  return (
    <div className="flex items-center justify-between gap-3 text-sm text-ink-muted">
      <span className="whitespace-nowrap text-xs tabular-nums">
        {(page - 1) * pageSize + 1}–{Math.min(total, page * pageSize)} / {total}
      </span>
      <div className="flex items-center gap-3">
        <Button
          type="button"
          variant="secondary"
          size="icon"
          className="min-h-11 min-w-11"
          aria-label="Trang trước"
          disabled={page <= 1}
          onClick={() => onPageChange(page - 1)}
        >
          <ChevronLeft />
        </Button>
        <span className="whitespace-nowrap tabular-nums">
          Trang {page} / {totalPages}
        </span>
        <Button
          type="button"
          variant="secondary"
          size="icon"
          className="min-h-11 min-w-11"
          aria-label="Trang sau"
          disabled={page >= totalPages}
          onClick={() => onPageChange(page + 1)}
        >
          <ChevronRight />
        </Button>
      </div>
    </div>
  );
}
