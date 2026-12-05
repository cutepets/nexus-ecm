'use client';

import { useEffect } from 'react';
import { useRouter } from 'next/navigation';

export default function CheckOutPage() {
  const router = useRouter();
  useEffect(() => router.replace('/dashboard/cham-cong/ca-nhan'), [router]);
  return null;
}
