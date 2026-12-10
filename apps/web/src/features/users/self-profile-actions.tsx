'use client';

/* eslint-disable @next/next/no-img-element -- the editor previews local object URLs. */

import { ChangeEvent, FormEvent, useEffect, useRef, useState } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { toast } from 'sonner';
import { AlertTriangle, KeyRound, Pencil, Save, ShieldCheck } from 'lucide-react';
import { usePasswordRequirements } from '@/features/settings/api';
import { extractApiErrorMessage } from '@/features/settings/ui';
import { AvatarCropDialog } from '@/features/users/avatar-crop-dialog';
import {
  PasswordRequirementsChecklist,
  getEffectiveMinLength,
  validatePasswordRequirements,
} from '@/features/users/password-requirements-checklist';
import {
  uploadMyAvatar,
  useChangeMyPassword,
  useMyProfile,
  useUpdateMyProfile,
} from '@/features/users/self-profile';
import { useAuthStore } from '@/stores/auth-store';
import { Button } from '@/components/ui/button';
import { Dialog, DialogContent, DialogDescription, DialogTitle } from '@/components/ui/dialog';
import { Input } from '@/components/ui/input';

export function SelfProfileActions() {
  const user = useAuthStore((state) => state.user);
  const { data: profile } = useMyProfile();
  const queryClient = useQueryClient();
  const update = useUpdateMyProfile();
  const changePassword = useChangeMyPassword();
  const fileRef = useRef<HTMLInputElement>(null);
  const savingProfileRef = useRef(false);
  const [editOpen, setEditOpen] = useState(false);
  const [passwordOpen, setPasswordOpen] = useState(false);
  const { data: passwordRequirements, isLoading: passwordRequirementsLoading } =
    usePasswordRequirements(passwordOpen);
  const effectiveMinLength = getEffectiveMinLength(passwordRequirements);
  const [salaryBankName, setSalaryBankName] = useState('');
  const [salaryBankAccount, setSalaryBankAccount] = useState('');
  const [username, setUsername] = useState('');
  const [avatarPreview, setAvatarPreview] = useState<string | null>(null);
  const [avatarFile, setAvatarFile] = useState<File | null>(null);
  const [avatarPortraitFile, setAvatarPortraitFile] = useState<File | null>(null);
  const [avatarCropPreview, setAvatarCropPreview] = useState<string | null>(null);
  const [avatarCropFile, setAvatarCropFile] = useState<File | null>(null);
  const [cropCandidate, setCropCandidate] = useState<{
    file: File;
    sourceUrl: string;
    shape: 'circle' | 'portrait';
  } | null>(null);
  const [isSavingProfile, setIsSavingProfile] = useState(false);
  const [currentPassword, setCurrentPassword] = useState('');
  const [newPassword, setNewPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');

  useEffect(() => {
    if (!profile) return;
    setSalaryBankName(profile.employee?.salaryBankName ?? '');
    setSalaryBankAccount(profile.employee?.salaryBankAccount ?? '');
    setUsername(profile.username);
    setAvatarPreview(profile.avatarUrl ?? profile.employee?.photoUrl ?? null);
    setAvatarCropPreview(profile.avatarCropUrl);
  }, [profile]);

  const pickAvatar = (event: ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0];
    if (!file) return;
    if (!file.type.startsWith('image/') || file.size > 5 * 1024 * 1024) {
      toast.error('Chỉ nhận ảnh tối đa 5 MB.');
      return;
    }
    const sourceUrl = URL.createObjectURL(file);
    setAvatarFile(file);
    setAvatarPreview(URL.createObjectURL(file));
    setAvatarPortraitFile(null);
    setAvatarCropFile(null);
    setCropCandidate({ file, sourceUrl, shape: 'portrait' });
    event.target.value = '';
  };

  const closeCrop = () => {
    if (cropCandidate?.sourceUrl.startsWith('blob:')) URL.revokeObjectURL(cropCandidate.sourceUrl);
    setCropCandidate(null);
  };

  const confirmCrop = (file: File) => {
    if (!cropCandidate) return;
    const preview = URL.createObjectURL(file);
    if (cropCandidate.shape === 'portrait') {
      setAvatarPortraitFile(file);
      setAvatarPreview(preview);
    } else {
      setAvatarCropFile(file);
      setAvatarCropPreview(preview);
    }
    closeCrop();
  };

  const editAvatarCrop = (shape: 'circle' | 'portrait') => {
    if (!profile) return;
    const sourceFile =
      avatarFile ?? new File([], shape === 'portrait' ? 'portrait.jpg' : 'avatar.jpg');
    const sourceUrl = avatarFile
      ? URL.createObjectURL(avatarFile)
      : (profile.avatarOriginalUrl ?? profile.avatarUrl ?? profile.employee?.photoUrl);
    if (sourceUrl) setCropCandidate({ file: sourceFile, sourceUrl, shape });
  };

  const saveProfile = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (!profile || savingProfileRef.current) return;
    if (avatarFile && !avatarPortraitFile) {
      toast.error('Hoàn tất căn ảnh chân dung trước khi lưu ảnh mới.');
      return;
    }
    savingProfileRef.current = true;
    setIsSavingProfile(true);
    try {
      const avatarKey = avatarFile ? await uploadMyAvatar(avatarFile) : undefined;
      const avatarPortraitKey = avatarPortraitFile
        ? await uploadMyAvatar(avatarPortraitFile)
        : undefined;
      const avatarCropKey = avatarCropFile ? await uploadMyAvatar(avatarCropFile) : undefined;
      const result = await update.mutateAsync({
        avatarKey,
        avatarPortraitKey,
        avatarCropKey: avatarFile && !avatarCropFile ? null : avatarCropKey,
        ...(profile.employee?.employeeNo.toUpperCase() === 'ADMIN-001' &&
        username.trim().toLowerCase() !== profile.username
          ? { username: username.trim().toLowerCase() }
          : {}),
        ...(profile.employee
          ? { salaryBankName: salaryBankName.trim(), salaryBankAccount: salaryBankAccount.trim() }
          : {}),
      });
      queryClient.setQueryData(['my-profile'], result);
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: ['attendance', 'roster'] }),
        queryClient.invalidateQueries({ queryKey: ['employees'] }),
      ]);
      const auth = useAuthStore.getState();
      const baseUser = auth.realUser ?? auth.user;
      if (auth.accessToken && auth.refreshToken && baseUser) {
        auth.setAuth({
          accessToken: auth.accessToken,
          refreshToken: auth.refreshToken,
          user: {
            ...baseUser,
            avatarUrl: result.avatarUrl,
            avatarPortraitUrl: result.avatarUrl,
            avatarCropUrl: result.avatarCropUrl,
          },
        });
      }
      setAvatarFile(null);
      setAvatarPortraitFile(null);
      setAvatarCropFile(null);
      setAvatarPreview(result.avatarUrl);
      setAvatarCropPreview(result.avatarCropUrl);
      setUsername(result.username);
      if (result.username !== profile.username) {
        toast.success('Đã đổi tên đăng nhập. Vui lòng đăng nhập lại bằng tên mới.');
        useAuthStore.getState().clear();
        window.location.assign('/login');
        return;
      }
      setEditOpen(false);
      toast.success('Đã lưu cập nhật cá nhân');
    } catch {
      toast.error('Không thể lưu cập nhật. Vui lòng thử lại.');
    } finally {
      savingProfileRef.current = false;
      setIsSavingProfile(false);
    }
  };

  const savePassword = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const policyError = validatePasswordRequirements(newPassword, passwordRequirements);
    if (policyError) return toast.error(policyError);
    if (newPassword !== confirmPassword) return toast.error('Xác nhận mật khẩu chưa khớp.');
    try {
      await changePassword.mutateAsync({ currentPassword, newPassword });
      toast.success('Đã đổi mật khẩu. Hãy đăng nhập lại để tiếp tục.');
      useAuthStore.getState().clear();
      window.location.assign('/login');
    } catch (error) {
      toast.error(
        extractApiErrorMessage(error, 'Không thể đổi mật khẩu. Kiểm tra lại mật khẩu hiện tại.'),
      );
    }
  };

  return (
    <>
      <Button
        variant="secondary"
        aria-label="Cập nhật ảnh đại diện và ngân hàng"
        title="Cập nhật ảnh đại diện và ngân hàng"
        onClick={() => setEditOpen(true)}
      >
        <Pencil />
      </Button>
      <Button
        variant="secondary"
        aria-label="Đổi mật khẩu"
        title="Đổi mật khẩu"
        onClick={() => setPasswordOpen(true)}
      >
        <KeyRound />
      </Button>

      <Dialog open={editOpen} onOpenChange={setEditOpen}>
        <DialogContent className="p-6">
          <DialogTitle>Cập nhật hồ sơ</DialogTitle>
          <DialogDescription>
            Thay ảnh chân dung, icon tròn và thông tin nhận lương.
          </DialogDescription>
          {profile && (
            <form onSubmit={saveProfile} className="mt-5 space-y-5">
              <div className="space-y-6">
                <div className="flex flex-col items-center gap-3 sm:flex-row sm:items-end">
                  <button
                    type="button"
                    onClick={() => fileRef.current?.click()}
                    className="flex h-36 w-28 items-center justify-center overflow-hidden rounded-3xl border-2 border-ink bg-canvas text-sm text-ink-muted"
                  >
                    {avatarPreview ? (
                      <img
                        src={avatarPreview}
                        alt="Ảnh chân dung"
                        className="h-full w-full object-cover"
                      />
                    ) : (
                      'Chọn ảnh'
                    )}
                  </button>
                  <div className="flex items-center gap-2">
                    <Button
                      type="button"
                      size="sm"
                      variant="secondary"
                      disabled={!avatarFile && !profile.avatarOriginalUrl && !profile.avatarUrl}
                      onClick={() => editAvatarCrop('portrait')}
                    >
                      Căn ảnh chân dung
                    </Button>
                    <Button
                      type="button"
                      size="sm"
                      variant="secondary"
                      disabled={!avatarFile && !profile.avatarOriginalUrl && !profile.avatarUrl}
                      onClick={() => editAvatarCrop('circle')}
                    >
                      Tạo icon
                    </Button>
                    {avatarCropPreview && (
                      <img
                        src={avatarCropPreview}
                        alt="Icon tròn"
                        className="size-10 rounded-full object-cover"
                      />
                    )}
                  </div>
                  <input
                    ref={fileRef}
                    type="file"
                    accept="image/png,image/jpeg,image/webp"
                    onChange={pickAvatar}
                    className="hidden"
                  />
                </div>
                {profile.employee?.employeeNo.toUpperCase() === 'ADMIN-001' && (
                  <label className="grid gap-1.5 text-sm font-medium">
                    Tên đăng nhập
                    <input
                      value={username}
                      onChange={(event) =>
                        setUsername(event.target.value.replace(/\s/g, '').toLowerCase())
                      }
                      autoComplete="username"
                      minLength={3}
                      maxLength={32}
                      pattern="[a-z0-9][a-z0-9._-]{1,30}[a-z0-9]"
                      required
                      className="input"
                    />
                  </label>
                )}
                {profile.employee && (
                  <section className="rounded-xl border border-border bg-canvas/40 p-4 sm:p-5">
                    <h3 className="text-sm font-semibold">Thông tin nhận lương</h3>
                    <div className="mt-4 grid gap-4">
                      <label className="grid gap-1.5 text-sm font-medium">
                        Ngân hàng
                        <input
                          value={salaryBankName}
                          onChange={(event) => setSalaryBankName(event.target.value)}
                          placeholder="VD: Vietcombank"
                          className="input"
                        />
                      </label>
                      <label className="grid gap-1.5 text-sm font-medium">
                        STK nhận lương
                        <input
                          value={salaryBankAccount}
                          onChange={(event) => setSalaryBankAccount(event.target.value)}
                          inputMode="numeric"
                          placeholder="0123456789"
                          className="input"
                        />
                      </label>
                    </div>
                  </section>
                )}
              </div>
              <div className="flex justify-end">
                <Button disabled={isSavingProfile || update.isPending} type="submit">
                  <Save />
                  {isSavingProfile || update.isPending ? 'Đang lưu…' : 'Lưu'}
                </Button>
              </div>
            </form>
          )}
        </DialogContent>
      </Dialog>

      <Dialog
        open={passwordOpen}
        onOpenChange={(open) => {
          setPasswordOpen(open);
          if (!open) {
            setCurrentPassword('');
            setNewPassword('');
            setConfirmPassword('');
          }
        }}
      >
        <DialogContent className="p-6">
          <DialogTitle>Đổi mật khẩu</DialogTitle>
          <DialogDescription>Nhập mật khẩu hiện tại và mật khẩu mới.</DialogDescription>
          {user?.passwordExpired ? (
            <div
              role="status"
              className="mt-4 flex items-start gap-2 rounded-xl border border-amber-200 bg-amber-50/80 px-3 py-2 text-xs text-amber-950"
            >
              <AlertTriangle className="mt-0.5 size-4 shrink-0 text-amber-700" aria-hidden="true" />
              <span>
                Mật khẩu hiện tại đã quá hạn đổi định kỳ. Hãy đặt mật khẩu mới theo quy tắc bên
                dưới.
              </span>
            </div>
          ) : null}
          <form onSubmit={savePassword} className="mt-5 space-y-4">
            <label className="grid gap-1.5 text-sm font-medium">
              Mật khẩu hiện tại
              <Input
                type="password"
                autoComplete="current-password"
                value={currentPassword}
                onChange={(event) => setCurrentPassword(event.target.value)}
                required
                className="h-10"
              />
            </label>
            <label className="grid gap-1.5 text-sm font-medium">
              Mật khẩu mới
              <Input
                type="password"
                autoComplete="new-password"
                value={newPassword}
                onChange={(event) => setNewPassword(event.target.value)}
                minLength={effectiveMinLength}
                required
                className="h-10"
              />
            </label>
            <PasswordRequirementsChecklist
              password={newPassword}
              requirements={passwordRequirements}
              isLoading={passwordRequirementsLoading}
            />
            <label className="grid gap-1.5 text-sm font-medium">
              Xác nhận mật khẩu
              <Input
                type="password"
                autoComplete="new-password"
                value={confirmPassword}
                onChange={(event) => setConfirmPassword(event.target.value)}
                minLength={effectiveMinLength}
                required
                className="h-10"
              />
            </label>
            <div className="flex justify-end gap-2">
              <Button
                type="button"
                variant="secondary"
                disabled={changePassword.isPending}
                onClick={() => setPasswordOpen(false)}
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
      <Dialog open={Boolean(cropCandidate)} onOpenChange={(open) => !open && closeCrop()}>
        {cropCandidate && (
          <AvatarCropDialog
            file={cropCandidate.file}
            sourceUrl={cropCandidate.sourceUrl}
            shape={cropCandidate.shape}
            onCancel={closeCrop}
            onConfirm={confirmCrop}
          />
        )}
      </Dialog>
    </>
  );
}
