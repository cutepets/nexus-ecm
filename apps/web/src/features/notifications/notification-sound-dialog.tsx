'use client';

import { useEffect, useRef, useState } from 'react';
import { Bell, Save, Trash2, Upload, Volume2 } from 'lucide-react';
import { toast } from 'sonner';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogTitle,
} from '@/components/ui/dialog';
import {
  MAX_CUSTOM_SOUND_BYTES,
  previewNotificationSound,
} from '@/features/notifications/sound';
import { cn } from '@/lib/utils';
import {
  NOTIFICATION_TONE_OPTIONS,
  useNotificationPreferences,
  type NotificationTone,
} from '@/stores/notification-preferences';

type BrowserNotificationState = NotificationPermission | 'unsupported';

interface DraftPreferences {
  soundEnabled: boolean;
  browserNotificationsEnabled: boolean;
  tone: NotificationTone;
  volume: number;
  customSoundDataUrl: string | null;
  customSoundName: string | null;
}

function readBrowserNotificationPermission(): BrowserNotificationState {
  if (typeof window === 'undefined' || !('Notification' in window)) {
    return 'unsupported';
  }
  return window.Notification.permission;
}

function ToggleSwitch({
  checked,
  disabled,
  ariaLabel,
  onCheckedChange,
}: {
  checked: boolean;
  disabled?: boolean;
  ariaLabel: string;
  onCheckedChange: (next: boolean) => void;
}) {
  return (
    <button
      type="button"
      role="switch"
      aria-checked={checked}
      aria-label={ariaLabel}
      disabled={disabled}
      onClick={() => onCheckedChange(!checked)}
      className={cn(
        'relative mt-0.5 inline-flex h-6 w-11 shrink-0 cursor-pointer items-center rounded-full transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent-purple/40 disabled:cursor-not-allowed disabled:opacity-50',
        checked ? 'bg-ink' : 'bg-border',
      )}
    >
      <span
        className={cn(
          'pointer-events-none block size-4 rounded-full bg-white shadow-sm transition-transform',
          checked ? 'translate-x-6' : 'translate-x-1',
        )}
      />
    </button>
  );
}

export interface NotificationSoundDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  onBrowserPermissionChange?: (permission: BrowserNotificationState) => void;
}

export function NotificationSoundDialog({
  open,
  onOpenChange,
  onBrowserPermissionChange,
}: NotificationSoundDialogProps) {
  const soundEnabled = useNotificationPreferences((state) => state.soundEnabled);
  const browserNotificationsEnabled = useNotificationPreferences(
    (state) => state.browserNotificationsEnabled,
  );
  const volume = useNotificationPreferences((state) => state.volume);
  const tone = useNotificationPreferences((state) => state.tone);
  const customSoundDataUrl = useNotificationPreferences(
    (state) => state.customSoundDataUrl,
  );
  const customSoundName = useNotificationPreferences(
    (state) => state.customSoundName,
  );
  const setSoundEnabled = useNotificationPreferences(
    (state) => state.setSoundEnabled,
  );
  const setBrowserNotificationsEnabled = useNotificationPreferences(
    (state) => state.setBrowserNotificationsEnabled,
  );
  const setVolume = useNotificationPreferences((state) => state.setVolume);
  const setTone = useNotificationPreferences((state) => state.setTone);
  const setCustomSound = useNotificationPreferences(
    (state) => state.setCustomSound,
  );

  const [draft, setDraft] = useState<DraftPreferences>({
    soundEnabled,
    browserNotificationsEnabled,
    tone,
    volume,
    customSoundDataUrl,
    customSoundName,
  });
  const [browserPermission, setBrowserPermission] =
    useState<BrowserNotificationState>('unsupported');
  const [requestingPermission, setRequestingPermission] = useState(false);
  const [uploadError, setUploadError] = useState('');
  const fileInputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (!open) return;
    setDraft({
      soundEnabled,
      browserNotificationsEnabled,
      tone,
      volume,
      customSoundDataUrl,
      customSoundName,
    });
    setUploadError('');
    const permission = readBrowserNotificationPermission();
    setBrowserPermission(permission);
    onBrowserPermissionChange?.(permission);
  }, [
    open,
    soundEnabled,
    browserNotificationsEnabled,
    tone,
    volume,
    customSoundDataUrl,
    customSoundName,
    onBrowserPermissionChange,
  ]);

  const handleRequestBrowserPermission = async () => {
    if (typeof window === 'undefined' || !('Notification' in window)) return;
    setRequestingPermission(true);
    try {
      const permission = await window.Notification.requestPermission();
      setBrowserPermission(permission);
      onBrowserPermissionChange?.(permission);
      if (permission === 'granted') {
        setDraft((prev) => ({ ...prev, browserNotificationsEnabled: true }));
        setBrowserNotificationsEnabled(true);
        toast.success('Đã bật thông báo trình duyệt.');
      } else {
        toast.error('Trình duyệt chưa cấp quyền thông báo.');
      }
    } finally {
      setRequestingPermission(false);
    }
  };

  const handleSelectCustomFile = (file: File | undefined) => {
    if (!file) return;
    if (!file.type.startsWith('audio/') || file.size > MAX_CUSTOM_SOUND_BYTES) {
      setUploadError('Chọn tệp âm thanh có dung lượng tối đa 2,5 MB.');
      if (fileInputRef.current) fileInputRef.current.value = '';
      return;
    }

    setUploadError('');
    const reader = new FileReader();
    reader.onload = () => {
      if (typeof reader.result !== 'string') {
        setUploadError('Không thể đọc tệp âm thanh.');
        return;
      }
      setDraft((prev) => ({
        ...prev,
        tone: 'CUSTOM',
        customSoundDataUrl: reader.result as string,
        customSoundName: file.name,
      }));
      toast.info(`Đã tải tệp "${file.name}".`);
    };
    reader.onerror = () => {
      setUploadError('Không thể đọc tệp âm thanh.');
    };
    reader.readAsDataURL(file);
    if (fileInputRef.current) fileInputRef.current.value = '';
  };

  const handleClearCustomFile = () => {
    setUploadError('');
    setDraft((prev) => ({
      ...prev,
      customSoundDataUrl: null,
      customSoundName: null,
      tone: prev.tone === 'CUSTOM' ? 'CHIME' : prev.tone,
    }));
  };

  const handlePreview = () => {
    if (!draft.soundEnabled || draft.volume <= 0) {
      toast.info('Âm thông báo đang tắt hoặc âm lượng bằng 0%.');
      return;
    }
    if (draft.tone === 'CUSTOM' && !draft.customSoundDataUrl) {
      toast.warning('Vui lòng chọn tệp âm thanh trước khi nghe thử.');
      return;
    }
    const played = previewNotificationSound({
      tone: draft.tone,
      volume: draft.volume,
      customSoundDataUrl: draft.customSoundDataUrl,
    });
    if (!played) {
      toast.error('Trình duyệt hiện chưa cho phép phát âm thanh.');
    }
  };

  const handleSave = () => {
    if (
      draft.soundEnabled &&
      draft.tone === 'CUSTOM' &&
      !draft.customSoundDataUrl
    ) {
      setUploadError(
        'Vui lòng chọn tệp âm thanh riêng hoặc đổi sang kiểu âm khác.',
      );
      return;
    }

    try {
      setCustomSound(draft.customSoundDataUrl, draft.customSoundName);
      setSoundEnabled(draft.soundEnabled);
      setBrowserNotificationsEnabled(draft.browserNotificationsEnabled);
      setVolume(draft.volume);
      setTone(draft.tone);
      toast.success('Đã lưu cài đặt âm thông báo.');
      onOpenChange(false);
    } catch {
      setUploadError(
        'Không thể lưu tệp âm thanh vào trình duyệt. Hãy chọn tệp nhỏ hơn.',
      );
    }
  };

  const browserBadge = (() => {
    if (browserPermission === 'unsupported') {
      return { tone: 'neutral' as const, label: 'Không hỗ trợ' };
    }
    if (browserPermission === 'denied') {
      return { tone: 'red' as const, label: 'Đã chặn' };
    }
    if (browserPermission === 'default') {
      return { tone: 'amber' as const, label: 'Chưa bật' };
    }
    return draft.browserNotificationsEnabled
      ? { tone: 'mint' as const, label: 'Đã bật' }
      : { tone: 'neutral' as const, label: 'Đang tắt' };
  })();

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-w-lg p-5 sm:p-6">
        <div className="pr-8">
          <div className="flex flex-wrap items-center gap-2">
            <DialogTitle>Âm thông báo</DialogTitle>
            <Badge tone="cyan">Thiết bị này</Badge>
          </div>
          <DialogDescription>
            Cài đặt cá nhân lưu cục bộ trên trình duyệt này, mọi vai trò đều có
            thể tự điều chỉnh.
          </DialogDescription>
        </div>

        <div className="mt-4 space-y-4">
          <div className="space-y-2.5">
            <div className="flex items-start justify-between gap-3 rounded-xl border border-border/80 bg-canvas/50 px-3.5 py-3">
              <div className="min-w-0">
                <span className="text-sm font-medium text-ink">
                  Bật âm thông báo
                </span>
                <p className="mt-0.5 text-xs text-ink-muted">
                  Phát âm thanh mỗi khi có thông báo mới trên trình duyệt.
                </p>
              </div>
              <ToggleSwitch
                checked={draft.soundEnabled}
                ariaLabel="Bật âm thông báo"
                onCheckedChange={(checked) =>
                  setDraft((prev) => ({ ...prev, soundEnabled: checked }))
                }
              />
            </div>

            <div className="flex items-start justify-between gap-3 rounded-xl border border-border/80 bg-canvas/50 px-3.5 py-3">
              <div className="min-w-0">
                <div className="flex flex-wrap items-center gap-2">
                  <span className="text-sm font-medium text-ink">
                    Thông báo trình duyệt
                  </span>
                  <Badge tone={browserBadge.tone}>
                    <Bell className="size-3" />
                    {browserBadge.label}
                  </Badge>
                </div>
                <p className="mt-0.5 text-xs text-ink-muted">
                  {browserPermission === 'denied'
                    ? 'Trình duyệt đang chặn thông báo. Hãy cấp lại quyền ở biểu tượng ổ khóa trên thanh địa chỉ.'
                    : browserPermission === 'unsupported'
                      ? 'Trình duyệt hiện tại không hỗ trợ thông báo hệ thống.'
                      : 'Hiện thẻ thông báo ngoài màn hình khi bạn đang ở tab khác.'}
                </p>
              </div>

              {browserPermission === 'granted' ? (
                <ToggleSwitch
                  checked={draft.browserNotificationsEnabled}
                  ariaLabel="Bật hoặc tắt thông báo trình duyệt"
                  onCheckedChange={(checked) =>
                    setDraft((prev) => ({
                      ...prev,
                      browserNotificationsEnabled: checked,
                    }))
                  }
                />
              ) : browserPermission === 'default' ? (
                <Button
                  type="button"
                  variant="secondary"
                  size="sm"
                  disabled={requestingPermission}
                  onClick={() => void handleRequestBrowserPermission()}
                >
                  <Bell /> Bật thông báo
                </Button>
              ) : null}
            </div>
          </div>

          <div className="space-y-1.5">
            <span className="block text-sm font-medium text-ink">
              Kiểu âm báo
            </span>
            <div className="grid grid-cols-2 gap-2 sm:grid-cols-3">
              {NOTIFICATION_TONE_OPTIONS.map((opt) => {
                const active = draft.tone === opt.value;
                return (
                  <button
                    key={opt.value}
                    type="button"
                    disabled={!draft.soundEnabled}
                    aria-pressed={active}
                    onClick={() => {
                      setUploadError('');
                      setDraft((prev) => ({ ...prev, tone: opt.value }));
                    }}
                    className={cn(
                      'flex flex-col items-start rounded-xl border px-3 py-2.5 text-left transition-colors disabled:cursor-not-allowed disabled:opacity-50',
                      active
                        ? 'border-ink bg-ink text-white'
                        : 'border-border bg-canvas/50 text-ink hover:bg-canvas',
                    )}
                  >
                    <span className="text-sm font-semibold">{opt.label}</span>
                    <span
                      className={cn(
                        'mt-0.5 text-[11px]',
                        active ? 'text-white/80' : 'text-ink-muted',
                      )}
                    >
                      {opt.hint}
                    </span>
                  </button>
                );
              })}
            </div>
          </div>

          {draft.tone === 'CUSTOM' ? (
            <div className="space-y-2 rounded-xl border border-dashed border-border bg-canvas/50 px-3.5 py-2.5">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="min-w-0 flex-1">
                  <p className="text-xs font-medium text-ink">
                    Tệp âm thanh riêng (tối đa 2,5 MB)
                  </p>
                  <p className="truncate text-xs text-ink-muted">
                    {draft.customSoundName ||
                      'Chưa chọn tệp (.mp3, .wav, .ogg)'}
                  </p>
                </div>
                <input
                  ref={fileInputRef}
                  type="file"
                  accept="audio/*"
                  className="hidden"
                  onChange={(event) =>
                    handleSelectCustomFile(event.target.files?.[0])
                  }
                />
                <div className="flex items-center gap-1.5">
                  {draft.customSoundDataUrl ? (
                    <Button
                      type="button"
                      variant="ghost"
                      size="sm"
                      disabled={!draft.soundEnabled}
                      onClick={handleClearCustomFile}
                    >
                      <Trash2 /> Xóa tệp
                    </Button>
                  ) : null}
                  <Button
                    type="button"
                    variant="secondary"
                    size="sm"
                    disabled={!draft.soundEnabled}
                    onClick={() => fileInputRef.current?.click()}
                  >
                    <Upload /> Chọn tệp
                  </Button>
                </div>
              </div>
              {uploadError ? (
                <p className="text-xs text-red-600">{uploadError}</p>
              ) : null}
            </div>
          ) : uploadError ? (
            <p className="text-xs text-red-600">{uploadError}</p>
          ) : null}

          <div className="rounded-xl border border-border bg-canvas/40 p-3.5">
            <div className="flex items-center justify-between gap-2">
              <span className="text-sm font-medium text-ink">
                Âm lượng: {draft.soundEnabled ? draft.volume : 0}%
              </span>
              <Button
                type="button"
                variant="secondary"
                size="sm"
                disabled={
                  !draft.soundEnabled ||
                  draft.volume === 0 ||
                  (draft.tone === 'CUSTOM' && !draft.customSoundDataUrl)
                }
                onClick={handlePreview}
              >
                <Volume2 /> Nghe thử
              </Button>
            </div>
            <input
              type="range"
              min={0}
              max={100}
              aria-label="Âm lượng thông báo"
              disabled={!draft.soundEnabled}
              value={draft.volume}
              onChange={(event) =>
                setDraft((prev) => ({
                  ...prev,
                  volume: Number(event.target.value),
                }))
              }
              className="mt-2.5 w-full accent-ink disabled:cursor-not-allowed disabled:opacity-50"
            />
          </div>
        </div>

        <div className="mt-5 flex justify-end gap-2 border-t border-border pt-4">
          <Button
            type="button"
            variant="secondary"
            onClick={() => onOpenChange(false)}
          >
            Đóng
          </Button>
          <Button type="button" onClick={handleSave}>
            <Save /> Lưu
          </Button>
        </div>
      </DialogContent>
    </Dialog>
  );
}
