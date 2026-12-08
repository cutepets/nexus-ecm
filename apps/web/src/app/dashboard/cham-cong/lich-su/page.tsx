import { redirect } from 'next/navigation';

/** Company-wide attendance history now lives under /dashboard/bang-cong?view=daily. */
export default async function AttendanceHistoryPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const params = await searchParams;
  const target = new URLSearchParams();
  target.set('view', 'daily');
  for (const [key, value] of Object.entries(params)) {
    if (key === 'view' || key === 'mode' || value === undefined) continue;
    if (Array.isArray(value)) {
      for (const entry of value) target.append(key, entry);
    } else {
      target.set(key, value);
    }
  }
  redirect(`/dashboard/bang-cong?${target.toString()}`);
}
