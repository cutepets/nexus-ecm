'use client';

import { FormEvent, useEffect, useState } from 'react';
import { AlertTriangle, KeyRound, ShieldCheck, X } from 'lucide-react';
import { toast } from 'sonner';
import { Button } from '@/components/ui/button';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogTitle,
} from '@/components/ui/dialog';
import { Input } from '@/components/ui/input';
import { usePasswordRequirements } from '@/features/settings/api';
import { extractApiErrorMessage } from '@/features/settings/ui';
import {
  PasswordRequirementsChecklist,
  getEffectiveMinLength,
  validatePasswordRequirements,
} from '@/features/users/password-requirements-checklist';
import { useChangeMyPassword } from '@/features/users/self-profile';
import { useAuthStore } from '@/stores/auth-store';

export function PasswordExpiredBanner() {
  const user = useAuthStore((state) => state.user);
  const changePassword = useChangeMyPassword();
  const [dismissed, setDismissed] = useState(false);
  const [dialogOpen, setDialogOpen] = useState(false);
  const [currentPassword, setCurrentPassword] = useState('');
  const [newPassword, setNewPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');

  const { data: requirements, isLoading: requirementsLoading } =
    usePasswordRequirements(dialogOpen);

  useEffect(() => {
    if (!user?.id || !user.passwordExpired) {
      setDismissed(false);
      return;
    }
    const stored =
      sessionStorage.getItem(`password-expired-dismissed:${user.id}`) === '1';
    setDismissed(stored);
  }, [user?.id, user?.passwordExpired]);

  if (!user?.passwordExpired || user.mustChangePassword || dismissed) {
    return null;
  }

  const minLength = getEffectiveMinLength(requirements);

  const handleDismiss = () => {
    sessionStorage.setItem(`password-expired-dismissed:${user.id}`, '1');
    setDismissed(true);
  };

  const resetFields = () => {
    setCurrentPassword('');
    setNewPassword('');
    setConfirmPassword('');
  };

  const handleSubmit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const policyError = validatePasswordRequirements(newPassword, requirements);
    if (policyError) {
      toast.error(policyError);
      return;
    }
    if (newPassword !== confirmPassword) {
      toast.error('Xác nhận mật khẩu chưa khớp.');
      return;
    }
    try {
      await changePassword.mutateAsync({ currentPassword, newPassword });
      sessionStorage.removeItem(`password-expired-dismissed:${user.id}`);
      resetFields();
      setDialogOpen(false);
      toast.success('Đã đổi mật khẩu.');
    } catch (error) {
      toast.error(
        extractApiErrorMessage(
          error,
          'Không thể đổi mật khẩu. Kiểm tra lại mật khẩu hiện tại.',
        ),
      );
    }
  };

  return (
    <>
      <div
        role="status"
        className="mb-4 flex flex-wrap items-center justify-between gap-3 rounded-xl border border-amber-200 bg-amber-50/80 px-4 py-2.5 text-sm text-amber-950 print:hidden"
      >
        <div className="flex min-w-0 items-center gap-2.5">
          <AlertTriangle
            className="size-4 shrink-0 text-amber-700"
            aria-hidden="true"
          />
          <span className="text-xs sm:text-sm">
            Mật khẩu của bạn đã quá hạn đổi định kỳ. Hãy cập nhật mật khẩu mới
            để bảo vệ tài khoản.
          </span>
        </div>
        <div className="flex shrink-0 items-center gap-1.5">
          <Button
            type="button"
            size="sm"
            variant="secondary"
            onClick={() => setDialogOpen(true)}
          >
            <KeyRound className="size-3.5" /> Đổi mật khẩu
          </Button>
          <button
            type="button"
            aria-label="Đóng thông báo"
            onClick={handleDismiss}
            className="inline-flex size-8 items-center justify-center rounded-lg text-amber-800 hover:bg-amber-100"
          >
            <X className="size-4" />
          </button>
        </div>
      </div>

      <Dialog
        open={dialogOpen}
        onOpenChange={(open) => {
          setDialogOpen(open);
          if (!open) resetFields();
        }}
      >
        <DialogContent className="p-6">
          <DialogTitle>Đổi mật khẩu</DialogTitle>
          <DialogDescription>
            Nhập mật khẩu hiện tại và đặt mật khẩu mới theo quy tắc hiện hành.
          </DialogDescription>
          <form onSubmit={(e) => void handleSubmit(e)} className="mt-5 space-y-4">
            <label className="grid gap-1.5 text-sm font-medium">
              Mật khẩu hiện tại
              <Input
                type="password"
                autoComplete="current-password"
                value={currentPassword}
                onChange={(event) => setCurrentPassword(event.target.value)}
                required
              />
            </label>
            <label className="grid gap-1.5 text-sm font-medium">
              Mật khẩu mới
              <Input
                type="password"
                autoComplete="new-password"
                value={newPassword}
                onChange={(event) => setNewPassword(event.target.value)}
                minLength={minLength}
                required
              />
            </label>
            <PasswordRequirementsChecklist
              password={newPassword}
              requirements={requirements}
              isLoading={requirementsLoading}
            />
            <label className="grid gap-1.5 text-sm font-medium">
              Xác nhận mật khẩu
              <Input
                type="password"
                autoComplete="new-password"
                value={confirmPassword}
                onChange={(event) => setConfirmPassword(event.target.value)}
                minLength={minLength}
                required
              />
            </label>
            <div className="flex justify-end gap-2">
              <Button
                type="button"
                variant="secondary"
                disabled={changePassword.isPending}
                onClick={() => setDialogOpen(false)}
              >
                Hủy
              </Button>
              <Button type="submit" disabled={changePassword.isPending}>
                <ShieldCheck />
                {changePassword.isPending ? 'Đang đổi…' : 'Đổi mật khẩu'}
              </Button>
            </div>
          </form>
        </DialogContent>
      </Dialog>
    </>
  );
}
