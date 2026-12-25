import { useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import type { PayslipFieldSource } from '@nexus/shared';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { formatVnd } from '@/features/payroll/api';
import { api } from '@/lib/api-client';

type Props = {
  payslipId: string;
  /** API = app Spa đã gửi số; phiếu dùng số này và không cho nhập tay. */
  source: PayslipFieldSource | undefined;
};

export function SpaRevenueSource({ payslipId, source }: Props) {
  const [open, setOpen] = useState(false);
  const connected = source === 'API';
  const detail = useQuery({
    queryKey: ['payroll', 'spa-revenue', payslipId],
    queryFn: async () =>
      (
        await api.get<{ total: number | null; tickets: { code: string; amount: number }[] }>(
          `/payroll/payslips/${payslipId}/spa-revenue`,
        )
      ).data,
    enabled: connected && open,
  });

  if (!connected) {
    return (
      <div className="mt-1.5 flex flex-wrap items-center gap-1.5">
        <Badge tone={source === 'MANUAL' ? 'amber' : 'neutral'}>
          {source === 'MANUAL' ? 'Nhập tay' : 'Chưa đồng bộ'}
        </Badge>
        <span className="text-sm text-ink-muted">Chưa có số từ app Spa</span>
      </div>
    );
  }

  return (
    <div className="mt-1.5">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <Badge tone="mint">Tự động</Badge>
        <Button
          type="button"
          variant="ghost"
          size="sm"
          className="h-10 sm:h-8"
          aria-expanded={open}
          onClick={() => setOpen((value) => !value)}
        >
          {open ? 'Ẩn phiếu' : 'Chi tiết phiếu'}
        </Button>
      </div>
      {open ? (
        <ul className="mt-1 space-y-0.5 text-sm text-ink-muted">
          {detail.isPending ? <li>Đang tải…</li> : null}
          {detail.isError ? <li>Không tải được danh sách phiếu.</li> : null}
          {detail.data?.tickets.map((ticket) => (
            <li key={ticket.code} className="flex justify-between gap-2">
              <span className="truncate">{ticket.code}</span>
              <span className="tabular-nums">{formatVnd(ticket.amount)}</span>
            </li>
          ))}
        </ul>
      ) : null}
    </div>
  );
}
