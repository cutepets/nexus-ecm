'use client';

import { useState } from 'react';
import dynamic from 'next/dynamic';
import { useSearchParams } from 'next/navigation';
import { ShieldAlert } from 'lucide-react';
import { PageHeader } from '@/components/shared/page-header';
import { Badge } from '@/components/ui/badge';
import { EmptyState } from '@/components/shared/empty-state';
import { EmployeeSelect } from '@/features/attendance/employee-select';
import { useFaceStatus } from '@/features/attendance/api';
import { useAuthStore } from '@/stores/auth-store';

const EnrollScanner = dynamic(
  () => import('@/features/attendance/enroll-scanner').then((module) => module.EnrollScanner),
  { ssr: false },
);

export default function EnrollPage() {
  const canEnroll = useAuthStore((s) => s.hasPermission('attendance:face:enroll'));
  const searchParams = useSearchParams();
  const [employeeId, setEmployeeId] = useState(() => searchParams.get('employeeId') ?? '');
  const { data: status } = useFaceStatus(employeeId);

  if (!canEnroll) {
    return (
      <div className="space-y-6">
        <PageHeader title="Đăng ký khuôn mặt" />
        <EmptyState
          icon={ShieldAlert}
          title="Chưa có quyền đăng ký khuôn mặt"
        />
      </div>
    );
  }

  return (
    <div className="space-y-6">
      <PageHeader title="Đăng ký khuôn mặt" />
      <EmployeeSelect value={employeeId} onChange={setEmployeeId} />
      {employeeId && (
        <>
          {status?.enrolled && (
            <p className="text-center text-sm text-ink-muted">
              <Badge tone="mint">Đã đăng ký</Badge> {status.profiles} mẫu
            </p>
          )}
          {!status?.enrolled && <EnrollScanner employeeId={employeeId} />}
        </>
      )}
    </div>
  );
}
