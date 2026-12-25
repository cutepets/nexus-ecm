'use client';

import { useEffect } from 'react';
import '@/lib/api-client';
import { reportThrown } from '@/lib/error-report';

export default function GlobalError({ error, reset }: { error: Error; reset: () => void }) {
  useEffect(() => reportThrown('crash', error), [error]);
  return (
    <html lang="vi">
      <body>
        <p>Ứng dụng bị lỗi</p>
        <button type="button" onClick={reset}>
          Thử lại
        </button>
      </body>
    </html>
  );
}
