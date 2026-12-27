'use client';

import { useEffect } from 'react';
import { Button } from '@/components/ui/button';
import { claimAutoReload, isChunkLoadError } from '@/lib/chunk-load-error';
import { reportThrown } from '@/lib/error-report';

export default function ErrorScreen({ error, reset }: { error: Error; reset: () => void }) {
  useEffect(() => {
    reportThrown('crash', error);
    // Chờ một nhịp để log lỗi kịp gửi trước khi trang bị tải lại.
    if (isChunkLoadError(error) && claimAutoReload()) {
      setTimeout(() => window.location.reload(), 1500);
    }
  }, [error]);
  return (
    <div className="flex min-h-[60vh] flex-col items-center justify-center gap-3 p-4">
      <p className="text-sm text-ink">Màn này bị lỗi</p>
      {/* reset() không gửi lại yêu cầu file đã tải hỏng, phải tải lại cả trang. */}
      <Button
        type="button"
        onClick={() => (isChunkLoadError(error) ? window.location.reload() : reset())}
      >
        Thử lại
      </Button>
    </div>
  );
}
