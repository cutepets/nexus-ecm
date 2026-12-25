'use client';

import { useEffect } from 'react';
import { Button } from '@/components/ui/button';
import { reportThrown } from '@/lib/error-report';

export default function ErrorScreen({ error, reset }: { error: Error; reset: () => void }) {
  useEffect(() => reportThrown('crash', error), [error]);
  return (
    <div className="flex min-h-[60vh] flex-col items-center justify-center gap-3 p-4">
      <p className="text-sm text-ink">Màn này bị lỗi</p>
      <Button type="button" onClick={reset}>
        Thử lại
      </Button>
    </div>
  );
}
