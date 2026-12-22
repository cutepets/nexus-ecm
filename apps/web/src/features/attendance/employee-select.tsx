'use client';

import { Label } from '@/components/ui/label';
import { EmployeeCombobox } from '@/features/employees/employee-combobox';

/**
 * Picks which employee the kiosk acts for. In a self-service deployment this
 * would be derived from the logged-in user; for admin/kiosk use it's explicit.
 */
export function EmployeeSelect({
  value,
  onChange,
}: {
  value: string;
  onChange: (id: string) => void;
}) {
  return (
    <div className="mx-auto max-w-md">
      <Label htmlFor="employee-select">Nhân viên</Label>
      <EmployeeCombobox id="employee-select" value={value} onChange={(id) => onChange(id)} />
    </div>
  );
}
