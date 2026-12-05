'use client';

import { useEffect } from 'react';
import { useRouter } from 'next/navigation';
import { useMyProfile } from '@/features/users/self-profile';

/** Keep old saved links working while the account settings page is retired. */
export default function ProfilPage() {
  const router = useRouter();
  const { data, isLoading } = useMyProfile();

  useEffect(() => {
    if (isLoading) return;
    router.replace(data?.employee?.id ? `/dashboard/nhan-vien/${data.employee.id}` : '/dashboard');
  }, [data?.employee?.id, isLoading, router]);

  return <p className="text-sm text-ink-muted">Đang mở hồ sơ nhân viên…</p>;
}
