'use client';

import { useEffect } from 'react';
import { useParams, useRouter } from 'next/navigation';
import { PageHeader } from '@/components/shared/page-header';
import { Skeleton } from '@/components/ui/skeleton';

export default function RewardPenaltyDetailPage() {
  const router = useRouter();
  const params = useParams<{ id: string }>();
  const id = typeof params?.id === 'string' ? params.id.trim() : '';

  useEffect(() => {
    if (id) {
      router.replace(`/dashboard/thuong-phat?slipId=${encodeURIComponent(id)}`);
    } else {
      router.replace('/dashboard/thuong-phat');
    }
  }, [id, router]);

  return (
    <div className="space-y-4">
      <PageHeader title="Chi tiết phiếu thưởng phạt" />
      <div className="space-y-3 rounded-card border border-border bg-card p-6 shadow-card">
        <Skeleton className="h-5 w-48" />
        <Skeleton className="h-28 w-full" />
      </div>
    </div>
  );
}
