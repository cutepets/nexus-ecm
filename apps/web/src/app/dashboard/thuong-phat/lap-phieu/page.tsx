'use client';

import { Suspense, useEffect } from 'react';
import { useRouter, useSearchParams } from 'next/navigation';
import { PageHeader } from '@/components/shared/page-header';
import { Skeleton } from '@/components/ui/skeleton';

function RedirectCreateOrEditContent() {
  const router = useRouter();
  const searchParams = useSearchParams();
  const editId = searchParams.get('editId')?.trim() || '';

  useEffect(() => {
    if (editId) {
      router.replace(`/dashboard/thuong-phat?editId=${encodeURIComponent(editId)}`);
    } else {
      router.replace('/dashboard/thuong-phat?create=1');
    }
  }, [editId, router]);

  return (
    <div className="space-y-4">
      <PageHeader title={editId ? 'Sửa phiếu thưởng phạt' : 'Lập phiếu thưởng phạt'} />
      <div className="space-y-3 rounded-card border border-border bg-card p-6 shadow-card">
        <Skeleton className="h-5 w-52" />
        <Skeleton className="h-28 w-full" />
      </div>
    </div>
  );
}

export default function CreateRewardPenaltySlipPage() {
  return (
    <Suspense
      fallback={
        <div className="space-y-4">
          <PageHeader title="Lập phiếu thưởng phạt" />
          <div className="space-y-3 rounded-card border border-border bg-card p-6 shadow-card">
            <Skeleton className="h-5 w-52" />
            <Skeleton className="h-28 w-full" />
          </div>
        </div>
      }
    >
      <RedirectCreateOrEditContent />
    </Suspense>
  );
}
