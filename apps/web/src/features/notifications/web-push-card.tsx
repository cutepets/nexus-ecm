'use client';

import { useEffect, useState } from 'react';
import { Bell, BellOff, Share, Smartphone } from 'lucide-react';
import { toast } from 'sonner';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import {
  detectPushEnvironment,
  fetchPushPublicKey,
  getExistingPushSubscription,
  subscribeCurrentDevice,
  unsubscribeCurrentDevice,
  type PushEnvironmentInfo,
} from '@/features/notifications/web-push';

type PushStatus =
  | 'loading'
  | 'needs-install'
  | 'unconfigured'
  | 'unsupported'
  | 'denied'
  | 'subscribed'
  | 'ready';

export function WebPushSettingsCard() {
  const [env, setEnv] = useState<PushEnvironmentInfo | null>(null);
  const [publicKey, setPublicKey] = useState<string | null>(null);
  const [serverEnabled, setServerEnabled] = useState<boolean>(false);
  const [subscribed, setSubscribed] = useState<boolean>(false);
  const [loading, setLoading] = useState<boolean>(true);
  const [busy, setBusy] = useState<boolean>(false);

  useEffect(() => {
    let active = true;

    async function load() {
      const detected = detectPushEnvironment();
      if (!active) return;
      setEnv(detected);

      try {
        const [config, existingSub] = await Promise.all([
          fetchPushPublicKey().catch(() => ({ enabled: false, publicKey: null })),
          detected.isSupported ? getExistingPushSubscription() : Promise.resolve(null),
        ]);
        if (!active) return;
        setServerEnabled(config.enabled);
        setPublicKey(config.publicKey);
        setSubscribed(Boolean(existingSub));
      } finally {
        if (active) setLoading(false);
      }
    }

    void load();
    return () => {
      active = false;
    };
  }, []);

  const status: PushStatus = (() => {
    if (loading || !env) return 'loading';
    if (env.needsHomeScreenInstall) return 'needs-install';
    if (!env.isSupported) return 'unsupported';
    if (!serverEnabled || !publicKey) return 'unconfigured';
    if (env.permission === 'denied') return 'denied';
    if (subscribed) return 'subscribed';
    return 'ready';
  })();

  const handleEnable = async () => {
    if (!publicKey || busy) return;
    setBusy(true);
    try {
      await subscribeCurrentDevice(publicKey);
      setSubscribed(true);
      setEnv(detectPushEnvironment());
      toast.success('Đã bật thông báo đẩy trên thiết bị này.');
    } catch (error) {
      setEnv(detectPushEnvironment());
      if (error instanceof Error && error.message === 'PERMISSION_DENIED') {
        toast.error('Thiết bị chưa cấp quyền thông báo.');
      } else {
        toast.error('Không thể bật thông báo đẩy. Vui lòng thử lại.');
      }
    } finally {
      setBusy(false);
    }
  };

  const handleDisable = async () => {
    if (busy) return;
    setBusy(true);
    try {
      await unsubscribeCurrentDevice();
      setSubscribed(false);
      toast.success('Đã tắt thông báo đẩy trên thiết bị này.');
    } catch {
      toast.error('Không thể tắt thông báo đẩy. Vui lòng thử lại.');
    } finally {
      setBusy(false);
    }
  };

  if (status === 'loading') return null;

  const badgeProps = (() => {
    switch (status) {
      case 'subscribed':
        return { tone: 'mint' as const, label: 'Đang bật' };
      case 'needs-install':
        return { tone: 'amber' as const, label: 'Cần cài ứng dụng' };
      case 'denied':
        return { tone: 'red' as const, label: 'Đã chặn' };
      case 'unconfigured':
        return { tone: 'neutral' as const, label: 'Chưa cấu hình' };
      case 'unsupported':
        return { tone: 'neutral' as const, label: 'Không hỗ trợ' };
      default:
        return { tone: 'neutral' as const, label: 'Chưa bật' };
    }
  })();

  return (
    <section
      aria-label="Thông báo đẩy trên thiết bị"
      data-web-push-card
      data-web-push-status={status}
      className="rounded-card border border-border bg-card p-4 shadow-card sm:px-5"
    >
      <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <div className="flex min-w-0 items-start gap-3">
          <span className="flex size-10 shrink-0 items-center justify-center rounded-xl bg-accent-purple/15 text-purple-700">
            {status === 'needs-install' ? (
              <Smartphone className="size-5" aria-hidden="true" />
            ) : (
              <Bell className="size-5" aria-hidden="true" />
            )}
          </span>
          <div className="min-w-0">
            <div className="flex flex-wrap items-center gap-2">
              <h2 className="text-sm font-semibold text-ink">Thông báo đẩy</h2>
              <Badge tone={badgeProps.tone}>{badgeProps.label}</Badge>
            </div>
            {status === 'needs-install' ? (
              <ol className="mt-1.5 space-y-1 text-xs leading-relaxed text-ink-muted">
                <li className="flex items-center gap-1.5">
                  <span>1. Chạm nút</span>
                  <Share className="inline size-3.5 shrink-0 text-ink" aria-hidden="true" />
                  <span className="font-medium text-ink">Chia sẻ</span>
                  <span>trong Safari.</span>
                </li>
                <li>
                  2. Chọn <span className="font-medium text-ink">Thêm vào Màn hình chính</span>.
                </li>
                <li>
                  3. Mở lại ứng dụng từ Màn hình chính rồi bấm{' '}
                  <span className="font-medium text-ink">Bật thông báo</span>.
                </li>
              </ol>
            ) : status === 'denied' ? (
              <p className="mt-1 text-xs text-ink-muted">
                Quyền thông báo đang bị chặn. Mở Cài đặt trên thiết bị để cho phép lại.
              </p>
            ) : status === 'unconfigured' ? (
              <p className="mt-1 text-xs text-ink-muted">
                Máy chủ chưa cấu hình khóa gửi thông báo đẩy.
              </p>
            ) : status === 'unsupported' ? (
              <p className="mt-1 text-xs text-ink-muted">
                {env && !env.isSecureContext
                  ? 'Cần truy cập qua kết nối HTTPS để bật thông báo đẩy.'
                  : 'Trình duyệt này chưa hỗ trợ thông báo đẩy.'}
              </p>
            ) : status === 'subscribed' ? (
              <p className="mt-1 text-xs text-ink-muted">
                Thiết bị này đang nhận thông báo ngay cả khi đóng ứng dụng.
              </p>
            ) : (
              <p className="mt-1 text-xs text-ink-muted">
                Nhận thông báo mới trực tiếp trên màn hình khóa của thiết bị này.
              </p>
            )}
          </div>
        </div>

        {status === 'ready' ? (
          <Button
            type="button"
            data-web-push-enable
            disabled={busy}
            onClick={() => void handleEnable()}
            className="min-h-11 shrink-0 sm:min-h-9"
          >
            <Bell className="size-4 shrink-0" aria-hidden="true" />
            <span>{busy ? 'Đang bật…' : 'Bật thông báo'}</span>
          </Button>
        ) : status === 'subscribed' ? (
          <Button
            type="button"
            variant="secondary"
            data-web-push-disable
            disabled={busy}
            onClick={() => void handleDisable()}
            className="min-h-11 shrink-0 sm:min-h-9"
          >
            <BellOff className="size-4 shrink-0" aria-hidden="true" />
            <span>{busy ? 'Đang tắt…' : 'Tắt thông báo'}</span>
          </Button>
        ) : null}
      </div>
    </section>
  );
}
