import { redirect } from 'next/navigation';

/** Keeps bookmarked legacy detail URLs working by opening the daily view in Bảng công. */
export default async function AttendanceHistoryDetailPage({
  params,
  searchParams,
}: {
  params: Promise<{ id: string }>;
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const { id } = await params;
  const query = await searchParams;
  const target = new URLSearchParams();
  target.set('view', 'daily');
  target.set('attendanceId', id);
  for (const [key, value] of Object.entries(query)) {
    if (key === 'view' || key === 'mode' || key === 'attendanceId' || value === undefined) continue;
    if (Array.isArray(value)) {
      for (const entry of value) target.append(key, entry);
    } else {
      target.set(key, value);
    }
  }
  redirect(`/dashboard/bang-cong?${target.toString()}`);
}
