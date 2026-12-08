import { Suspense } from 'react';
import { SettingsShell } from '@/features/settings/settings-shell';

export default function SettingsPage() {
  return (
    <Suspense
      fallback={
        <div className="rounded-card border border-border bg-card p-6 text-sm text-ink-muted shadow-card">
          Đang tải cài đặt…
        </div>
      }
    >
      <SettingsShell />
    </Suspense>
  );
}
