'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import { Download, RefreshCw, ShieldAlert } from 'lucide-react';
import { toast } from 'sonner';
import { Dialog, DialogContent, DialogDescription, DialogTitle } from '@/components/ui/dialog';
import { Button } from '@/components/ui/button';
import { api } from '@/lib/api-client';
import {
  getNativeAppInfo,
  getOtaPlugin,
  OTA_LOGIN_CHECK_FLAG,
  OTA_MANUAL_CHECK_EVENT,
  type NativeAppInfo,
  type OtaProgressEvent,
} from '@/lib/mobile-app';

interface AppVersionPayload {
  appId: string;
  platform: 'android' | 'ios';
  latestVersion: string;
  latestVersionCode: number;
  minSupportedVersionCode: number;
  forceUpdate: boolean;
  updateAvailable: boolean;
  releaseNotes: string[];
  downloadUrl: string;
  sha256: string;
  sizeBytes: number;
  publishedAt: string;
}

const DAILY_CHECK_STORAGE_KEY = 'nexus-ota-last-auto-check-at';
const SNOOZE_STORAGE_KEY = 'nexus-ota-snoozed-version';
const ONE_DAY_MS = 24 * 60 * 60 * 1000;

function formatBytes(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return '';
  if (bytes < 1024 * 1024) return `${Math.max(1, Math.round(bytes / 1024))} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

function isSnoozedForVersion(versionCode: number): boolean {
  try {
    const raw = window.localStorage.getItem(SNOOZE_STORAGE_KEY);
    if (!raw) return false;
    const parsed = JSON.parse(raw) as { versionCode?: number; until?: number };
    return parsed.versionCode === versionCode && Number(parsed.until ?? 0) > Date.now();
  } catch {
    return false;
  }
}

function snoozeVersionForOneDay(versionCode: number): void {
  try {
    window.localStorage.setItem(
      SNOOZE_STORAGE_KEY,
      JSON.stringify({ versionCode, until: Date.now() + ONE_DAY_MS }),
    );
  } catch {
    // Ignore storage failures.
  }
}

export function AppUpdateDialog() {
  const [appInfo, setAppInfo] = useState<NativeAppInfo | null>(null);
  const [updateInfo, setUpdateInfo] = useState<AppVersionPayload | null>(null);
  const [open, setOpen] = useState(false);
  const [installing, setInstalling] = useState(false);
  const [awaitingInstallPermission, setAwaitingInstallPermission] = useState(false);
  const [progress, setProgress] = useState<OtaProgressEvent | null>(null);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const checkingRef = useRef(false);

  const checkForUpdate = useCallback(async (mode: 'login' | 'auto' | 'manual') => {
    if (checkingRef.current) return;
    const nativeInfo = await getNativeAppInfo();
    if (!nativeInfo) {
      if (mode === 'manual') {
        toast.info('Tính năng cập nhật ứng dụng chỉ áp dụng trên app Android.');
      }
      return;
    }

    setAppInfo(nativeInfo);

    if (mode === 'auto') {
      try {
        const lastChecked = Number(window.localStorage.getItem(DAILY_CHECK_STORAGE_KEY) ?? '0');
        if (lastChecked > 0 && Date.now() - lastChecked < ONE_DAY_MS) {
          return;
        }
      } catch {
        // Proceed with check if storage is unavailable.
      }
    }

    checkingRef.current = true;
    try {
      const { data } = await api.get<AppVersionPayload>('/app/version', {
        params: {
          appId: nativeInfo.appId,
          platform: nativeInfo.platform,
          currentVersionCode: nativeInfo.versionCode,
        },
        headers: { 'Cache-Control': 'no-cache' },
        skipRolePreview: true,
        timeout: 8000,
      });

      try {
        window.localStorage.setItem(DAILY_CHECK_STORAGE_KEY, String(Date.now()));
      } catch {
        // Ignore storage failures.
      }

      const hasNewer =
        data.updateAvailable || data.latestVersionCode > nativeInfo.versionCode || data.forceUpdate;
      if (!hasNewer) {
        if (mode === 'manual') {
          toast.success(`Bạn đang dùng phiên bản mới nhất (v${nativeInfo.versionName})`);
        }
        return;
      }

      if (!data.forceUpdate && mode !== 'manual' && mode !== 'login') {
        if (isSnoozedForVersion(data.latestVersionCode)) {
          return;
        }
      }

      setUpdateInfo(data);
      setErrorMessage(null);
      setProgress(null);
      setAwaitingInstallPermission(false);
      setOpen(true);
    } catch {
      if (mode === 'manual') {
        toast.error('Không kiểm tra được phiên bản mới lúc này. Vui lòng thử lại sau.');
      }
    } finally {
      checkingRef.current = false;
    }
  }, []);

  const runDownloadAndInstall = useCallback(async (target: AppVersionPayload) => {
    const plugin = getOtaPlugin();
    if (!plugin) {
      window.open(target.downloadUrl, '_blank', 'noopener,noreferrer');
      return;
    }

    setErrorMessage(null);
    try {
      const perm = await plugin.canRequestPackageInstalls();
      if (!perm.allowed) {
        setAwaitingInstallPermission(true);
        await plugin.openUnknownAppSourcesSettings();
        return;
      }

      setAwaitingInstallPermission(false);
      setInstalling(true);
      setProgress({ stage: 'downloading', percent: 0, message: 'Đang tải bản cập nhật…' });
      const result = await plugin.downloadAndInstall({
        downloadUrl: target.downloadUrl,
        sha256: target.sha256,
        versionName: target.latestVersion,
        versionCode: target.latestVersionCode,
      });
      if (!result.ok) {
        setErrorMessage(result.message || 'Không thể tải hoặc cài bản cập nhật.');
      }
    } catch (error) {
      const message =
        error instanceof Error ? error.message : 'Cập nhật thất bại, vui lòng thử lại.';
      setErrorMessage(message);
    } finally {
      setInstalling(false);
    }
  }, []);

  useEffect(() => {
    const plugin = getOtaPlugin();
    void plugin?.cleanupOldApks?.().catch(() => undefined);

    let afterLogin = false;
    try {
      afterLogin = window.sessionStorage.getItem(OTA_LOGIN_CHECK_FLAG) === '1';
      if (afterLogin) {
        window.sessionStorage.removeItem(OTA_LOGIN_CHECK_FLAG);
      }
    } catch {
      afterLogin = false;
    }

    void checkForUpdate(afterLogin ? 'login' : 'auto');
  }, [checkForUpdate]);

  useEffect(() => {
    const onManualCheck = () => {
      void checkForUpdate('manual');
    };
    window.addEventListener(OTA_MANUAL_CHECK_EVENT, onManualCheck);
    return () => window.removeEventListener(OTA_MANUAL_CHECK_EVENT, onManualCheck);
  }, [checkForUpdate]);

  useEffect(() => {
    const plugin = getOtaPlugin();
    if (!plugin?.addListener) return;
    let handle: { remove: () => Promise<void> } | null = null;
    let active = true;

    void Promise.resolve(
      plugin.addListener('otaProgress', (event) => {
        if (!active) return;
        setProgress(event);
        if (event.stage === 'error' && event.message) {
          setErrorMessage(event.message);
          setInstalling(false);
        }
      }),
    ).then((sub) => {
      if (active) handle = sub;
      else void sub.remove();
    });

    return () => {
      active = false;
      void handle?.remove();
    };
  }, []);

  useEffect(() => {
    if (!awaitingInstallPermission || !updateInfo || installing) return;

    const resumeIfGranted = () => {
      if (document.visibilityState === 'hidden') return;
      const plugin = getOtaPlugin();
      if (!plugin) return;
      void plugin.canRequestPackageInstalls().then((perm) => {
        if (perm.allowed) {
          void runDownloadAndInstall(updateInfo);
        }
      });
    };

    window.addEventListener('focus', resumeIfGranted);
    document.addEventListener('visibilitychange', resumeIfGranted);
    return () => {
      window.removeEventListener('focus', resumeIfGranted);
      document.removeEventListener('visibilitychange', resumeIfGranted);
    };
  }, [awaitingInstallPermission, installing, runDownloadAndInstall, updateInfo]);

  if (!updateInfo) return null;

  const isForce = updateInfo.forceUpdate;
  const sizeLabel = formatBytes(updateInfo.sizeBytes);
  const pct = Math.max(0, Math.min(100, Math.round(progress?.percent ?? 0)));

  return (
    <Dialog
      open={open}
      onOpenChange={(nextOpen) => {
        if (!nextOpen && (isForce || installing)) return;
        if (!nextOpen) {
          snoozeVersionForOneDay(updateInfo.latestVersionCode);
        }
        setOpen(nextOpen);
      }}
    >
      <DialogContent
        onInteractOutside={(event) => {
          if (isForce || installing) event.preventDefault();
        }}
        onEscapeKeyDown={(event) => {
          if (isForce || installing) event.preventDefault();
        }}
      >
        <div className="space-y-1.5">
          <DialogTitle className="flex items-center gap-2">
            {isForce ? (
              <ShieldAlert className="size-5 text-amber-600" />
            ) : (
              <Download className="size-5 text-purple-700" />
            )}
            <span>
              {isForce ? 'Bắt buộc cập nhật ứng dụng' : 'Có phiên bản mới'} v
              {updateInfo.latestVersion}
            </span>
          </DialogTitle>
          <DialogDescription>
            {appInfo
              ? `Phiên bản hiện tại: v${appInfo.versionName}`
              : 'Bản cập nhật mới đã sẵn sàng'}
            {sizeLabel ? ` · Dung lượng ${sizeLabel}` : ''}
          </DialogDescription>
        </div>

        {updateInfo.releaseNotes.length > 0 ? (
          <ul className="list-disc space-y-1.5 pl-5 text-sm text-ink-muted">
            {updateInfo.releaseNotes.map((note) => (
              <li key={note}>{note}</li>
            ))}
          </ul>
        ) : null}

        {awaitingInstallPermission ? (
          <div className="rounded-xl border border-amber-200 bg-amber-50 p-3 text-sm text-amber-950">
            Hãy bật <strong>Cho phép từ nguồn này</strong> cho Cutepets HR rồi quay lại ứng dụng để
            tiếp tục cài đặt tự động.
          </div>
        ) : null}

        {installing ? (
          <div className="space-y-2">
            <div className="flex items-center justify-between text-xs text-ink-muted">
              <span>{progress?.message || 'Đang tải bản cập nhật…'}</span>
              <span className="tabular-nums font-medium">{pct}%</span>
            </div>
            <div className="h-2 w-full overflow-hidden rounded-full bg-canvas">
              <div
                className="h-full rounded-full bg-ink transition-all duration-200"
                style={{ width: `${pct}%` }}
              />
            </div>
          </div>
        ) : null}

        {errorMessage ? (
          <p className="rounded-xl bg-red-50 px-3 py-2 text-sm text-red-700" role="alert">
            {errorMessage}
          </p>
        ) : null}

        <div className="mt-5 flex flex-col-reverse justify-end gap-2 sm:flex-row">
          {!isForce ? (
            <Button
              type="button"
              variant="secondary"
              disabled={installing}
              onClick={() => {
                snoozeVersionForOneDay(updateInfo.latestVersionCode);
                setOpen(false);
              }}
            >
              Để sau
            </Button>
          ) : null}
          <Button
            type="button"
            disabled={installing}
            onClick={() => void runDownloadAndInstall(updateInfo)}
          >
            <RefreshCw className={installing ? 'animate-spin' : ''} />
            {installing ? 'Đang cập nhật…' : 'Cập nhật ngay'}
          </Button>
        </div>
      </DialogContent>
    </Dialog>
  );
}
