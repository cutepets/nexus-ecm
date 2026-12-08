'use client';

import { useState } from 'react';
import { Download } from 'lucide-react';
import { toast } from 'sonner';
import { Button } from '@/components/ui/button';
import { Dialog, DialogContent, DialogDescription, DialogTitle } from '@/components/ui/dialog';
import { Input } from '@/components/ui/input';
import { downloadAttendanceExcel, type AttendanceHistoryFilters } from './api';

export function AttendanceExportDialog({ filters }: { filters: AttendanceHistoryFilters }) {
  const [open, setOpen] = useState(false);
  const [from, setFrom] = useState('');
  const [to, setTo] = useState('');
  const [busy, setBusy] = useState(false);

  const exportFile = async () => {
    if (!from || !to) {
      toast.error('Vui lòng chọn ngày bắt đầu và ngày kết thúc.');
      return;
    }
    if (from > to) {
      toast.error('Ngày bắt đầu phải trước hoặc bằng ngày kết thúc.');
      return;
    }
    setBusy(true);
    try {
      const blob = await downloadAttendanceExcel({ ...filters, from, to });
      const url = URL.createObjectURL(blob);
      const link = document.createElement('a');
      link.href = url;
      link.download = `lich-su-cham-cong-${from}-den-${to}.xlsx`;
      document.body.appendChild(link);
      link.click();
      link.remove();
      window.setTimeout(() => URL.revokeObjectURL(url), 1000);
      setOpen(false);
    } catch {
      toast.error('Không xuất được file Excel.');
    } finally {
      setBusy(false);
    }
  };

  return (
    <>
      <Button
        type="button"
        variant="secondary"
        size="icon"
        className="h-11 w-11 min-h-0 min-w-0 lg:h-9 lg:w-9"
        aria-label="Xuất Excel"
        title="Xuất Excel"
        onClick={() => setOpen(true)}
      >
        <Download className="size-4" />
      </Button>
      <Dialog open={open} onOpenChange={(value) => !busy && setOpen(value)}>
        <DialogContent className="p-6">
          <DialogTitle>Xuất lịch sử chấm công</DialogTitle>
          <DialogDescription>Chọn khoảng thời gian cần xuất.</DialogDescription>
          <div className="mt-4 grid grid-cols-1 gap-3 sm:grid-cols-2">
            <label className="space-y-1 text-sm">
              <span>Từ ngày</span>
              <Input
                type="date"
                value={from}
                max={to || undefined}
                onChange={(event) => setFrom(event.target.value)}
              />
            </label>
            <label className="space-y-1 text-sm">
              <span>Đến ngày</span>
              <Input
                type="date"
                value={to}
                min={from || undefined}
                onChange={(event) => setTo(event.target.value)}
              />
            </label>
          </div>
          <div className="mt-5 flex justify-end">
            <Button type="button" disabled={busy} onClick={() => void exportFile()}>
              <Download className="size-4" /> {busy ? 'Đang xuất...' : 'Tải Excel'}
            </Button>
          </div>
        </DialogContent>
      </Dialog>
    </>
  );
}
