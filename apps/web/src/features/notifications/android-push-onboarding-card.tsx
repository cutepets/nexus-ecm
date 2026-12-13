'use client';

import { useCallback, useEffect, useState } from 'react';
import {
  BatteryCharging,
  BellRing,
  CheckCircle2,
  Send,
  ShieldCheck,
  Smartphone,
} from 'lucide-react';
import { toast } from 'sonner';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { getPushBridgePlugin, type NativePushStatus } from '@/lib/mobile-app';
import { useAuthStore } from '@/stores/auth-store';
import {
  fetchServerPushStatus,
  registerAndroidFcmToken,
  sendServerTestPush,
  syncAndroidFcmToken,
} from './android-push-bridge';

/**
 * Headless sync component mounted in DashboardLayout.
 * Automatically registers/refreshes the Android FCM token when logged in on the native app
 * and retries on reconnect / foreground resume if initial token registration has not succeeded yet.
 */
export function AndroidPushBridgeSync() {
  const userId = useAuthStore((state) => (state.realUser ?? state.user)?.id ?? null);

  useEffect(() => {
    if (!userId) return;
    const plugin = getPushBridgePlugin();
    if (!plugin) return;

    let active = true;
    let syncedForUser = false;

    const attemptSync = async () => {
      if (!active || syncedForUser) return;
      const result = await syncAndroidFcmToken().catch(() => ({
        synced: false,
        fcmConfigured: false,
        token: null,
      }));
      if (active && result.synced) {
        syncedForUser = true;
      }
    };

    void attemptSync();

    const handleRetryTrigger = () => {
      if (document.visibilityState === 'visible') {
        void attemptSync();
      }
    };
    window.addEventListener('online', handleRetryTrigger);
    document.addEventListener('visibilitychange', handleRetryTrigger);

    let handle: { remove: () => Promise<void> } | null = null;
    if (plugin.addListener) {
      void Promise.resolve(
        plugin.addListener('fcmTokenRefresh', (event) => {
          if (!active || !event?.token) return;
          void registerAndroidFcmToken(event.token, {
            manufacturer: event.manufacturer,
            model: event.model,
            osVersion: event.osVersion,
          })
            .then((res) => {
              if (active && res.registered) syncedForUser = true;
            })
            .catch(() => undefined);
        }),
      ).then((subscription) => {
        if (active) handle = subscription;
        else void subscription.remove();
      });
    }

    return () => {
      active = false;
      window.removeEventListener('online', handleRetryTrigger);
      document.removeEventListener('visibilitychange', handleRetryTrigger);
      void handle?.remove();
    };
  }, [userId]);

  return null;
}

/**
 * Native Android notification reliability & OEM battery optimization card
 * (Xiaomi/MIUI/HyperOS, Oppo/Realme/ColorOS, Vivo, Samsung + Doze whitelist).
 * Only renders when running inside the Capacitor Android shell (`PushBridge` available).
 */
export function AndroidPushOnboardingCard() {
  const [status, setStatus] = useState<NativePushStatus | null>(null);
  const [serverFcmEnabled, setServerFcmEnabled] = useState<boolean>(false);
  const [oemAcknowledged, setOemAcknowledged] = useState<boolean>(false);
  const [busy, setBusy] = useState<boolean>(false);

  const refresh = useCallback(async () => {
    const plugin = getPushBridgePlugin();
    if (!plugin) return;
    try {
      const [nativeStatus, serverStatus] = await Promise.all([
        plugin.getPushStatus(),
        fetchServerPushStatus().catch(() => ({ webPushEnabled: false, fcmEnabled: false })),
      ]);
      setStatus(nativeStatus);
      setServerFcmEnabled(serverStatus.fcmEnabled);
      if (nativeStatus.fcmConfigured && nativeStatus.token) {
        void registerAndroidFcmToken(nativeStatus.token, nativeStatus).catch(() => undefined);
      }
    } catch {
      // Ignore native bridge inspection errors.
    }
  }, []);

  useEffect(() => {
    void refresh();
    const onResume = () => {
      if (document.visibilityState === 'visible') {
        void refresh();
      }
    };
    window.addEventListener('focus', onResume);
    document.addEventListener('visibilitychange', onResume);
    return () => {
      window.removeEventListener('focus', onResume);
      document.removeEventListener('visibilitychange', onResume);
    };
  }, [refresh]);

  if (!status) return null;

  const plugin = getPushBridgePlugin();
  if (!plugin) return null;

  const isFullyReady =
    status.notificationsGranted &&
    status.batteryOptimizationIgnored &&
    (!status.hasOemAutostartScreen || oemAcknowledged);

  const handleRequestNotifications = async () => {
    if (busy) return;
    setBusy(true);
    try {
      const result = await plugin.requestNotificationPermission();
      if (result.granted) {
        toast.success('Đã cấp quyền hiển thị thông báo.');
      } else {
        await plugin.openAppNotificationSettings();
      }
      await refresh();
    } finally {
      setBusy(false);
    }
  };

  const handleOpenBatterySettings = async () => {
    if (busy) return;
    setBusy(true);
    try {
      await plugin.openBatteryOptimizationSettings();
    } finally {
      setBusy(false);
    }
  };

  const handleOpenOemAutostart = async () => {
    if (busy) return;
    setBusy(true);
    try {
      await plugin.openOemAutostartSettings();
      setOemAcknowledged(true);
    } finally {
      setBusy(false);
    }
  };

  const handleTestNotification = async () => {
    if (busy) return;
    setBusy(true);
    try {
      await plugin.scheduleLocalTestNotification({
        delaySeconds: 5,
        title: 'Kiểm tra nhắc chấm công',
        body: 'Thiết bị đã sẵn sàng nhận thông báo khi tắt màn hình.',
        channelId: 'nexus_attendance_urgent',
        actionUrl: '/dashboard/thong-bao',
      });
      if (status.fcmConfigured && serverFcmEnabled && status.token) {
        void sendServerTestPush(status.token).catch(() => undefined);
      }
      toast.success('Sẽ đổ chuông thử sau 5 giây — bạn có thể khóa màn hình ngay để kiểm tra.');
    } catch {
      toast.error('Không thể đặt thông báo thử lúc này.');
    } finally {
      setBusy(false);
    }
  };

  return (
    <section
      aria-label="Tối ưu thông báo trên Android"
      data-android-push-onboarding
      className="rounded-card border border-border bg-card p-4 shadow-card sm:px-5"
    >
      <div className="flex flex-col gap-4">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div className="flex min-w-0 items-start gap-3">
            <span className="flex size-10 shrink-0 items-center justify-center rounded-xl bg-accent-purple/15 text-purple-700">
              <Smartphone className="size-5" aria-hidden="true" />
            </span>
            <div className="min-w-0">
              <div className="flex flex-wrap items-center gap-2">
                <h2 className="text-sm font-semibold text-ink">
                  Đảm bảo nhận thông báo 100% (Android)
                </h2>
                <Badge tone={isFullyReady ? 'mint' : 'amber'}>
                  {isFullyReady ? 'Đã tối ưu' : 'Cần hoàn tất'}
                </Badge>
                {!status.fcmConfigured || !serverFcmEnabled ? (
                  <Badge tone="neutral">FCM chờ kích hoạt</Badge>
                ) : (
                  <Badge tone="mint">FCM sẵn sàng</Badge>
                )}
              </div>
              <p className="mt-1 text-xs text-ink-muted">
                {status.oemTitle}
                {status.model ? ` · ${status.manufacturer} ${status.model}` : ''}
              </p>
            </div>
          </div>

          <Button
            type="button"
            variant="secondary"
            disabled={busy}
            onClick={() => void handleTestNotification()}
            className="min-h-10 shrink-0"
          >
            <Send className="size-4 shrink-0" aria-hidden="true" />
            <span>Gửi thử sau 5 giây</span>
          </Button>
        </div>

        <div className="grid gap-2.5 sm:grid-cols-3">
          <div className="flex items-center justify-between gap-2 rounded-xl border border-border bg-canvas/50 px-3 py-2.5">
            <div className="min-w-0">
              <p className="text-xs font-semibold text-ink">1. Quyền thông báo</p>
              <p className="text-xs text-ink-muted">
                {status.notificationsGranted ? 'Đã bật' : 'Chưa cấp quyền'}
              </p>
            </div>
            {status.notificationsGranted ? (
              <CheckCircle2 className="size-5 shrink-0 text-emerald-600" aria-hidden="true" />
            ) : (
              <Button
                type="button"
                size="sm"
                disabled={busy}
                onClick={() => void handleRequestNotifications()}
              >
                <BellRing className="size-3.5" aria-hidden="true" />
                <span>Cấp quyền</span>
              </Button>
            )}
          </div>

          <div className="flex items-center justify-between gap-2 rounded-xl border border-border bg-canvas/50 px-3 py-2.5">
            <div className="min-w-0">
              <p className="text-xs font-semibold text-ink">2. Không hạn chế pin</p>
              <p className="text-xs text-ink-muted">
                {status.batteryOptimizationIgnored ? 'Đã cho chạy nền' : 'Đang bị giới hạn pin'}
              </p>
            </div>
            {status.batteryOptimizationIgnored ? (
              <CheckCircle2 className="size-5 shrink-0 text-emerald-600" aria-hidden="true" />
            ) : (
              <Button
                type="button"
                size="sm"
                variant="secondary"
                disabled={busy}
                onClick={() => void handleOpenBatterySettings()}
              >
                <BatteryCharging className="size-3.5" aria-hidden="true" />
                <span>Mở pin</span>
              </Button>
            )}
          </div>

          {status.hasOemAutostartScreen ? (
            <div className="flex items-center justify-between gap-2 rounded-xl border border-border bg-canvas/50 px-3 py-2.5">
              <div className="min-w-0">
                <p className="text-xs font-semibold text-ink">3. Tự khởi chạy hãng</p>
                <p className="text-xs text-ink-muted">
                  {oemAcknowledged ? 'Đã mở cài đặt hãng' : 'Cần bật trên máy hãng'}
                </p>
              </div>
              <Button
                type="button"
                size="sm"
                variant={oemAcknowledged ? 'secondary' : 'primary'}
                disabled={busy}
                onClick={() => void handleOpenOemAutostart()}
              >
                <ShieldCheck className="size-3.5" aria-hidden="true" />
                <span>Cài đặt hãng</span>
              </Button>
            </div>
          ) : null}
        </div>

        {status.oemSteps.length > 0 ? (
          <ol className="list-decimal space-y-1 pl-5 text-xs leading-relaxed text-ink-muted">
            {status.oemSteps.map((step) => (
              <li key={step}>{step}</li>
            ))}
          </ol>
        ) : null}
      </div>
    </section>
  );
}
