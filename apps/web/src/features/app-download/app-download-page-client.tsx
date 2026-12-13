'use client';

import { useEffect, useMemo, useRef, useState } from 'react';
import Image from 'next/image';
import Link from 'next/link';
import {
  AlertTriangle,
  ArrowLeft,
  Check,
  ChevronDown,
  Copy,
  Download,
  Smartphone,
} from 'lucide-react';
import { toast } from 'sonner';
import { useCompanyBranding } from '@/features/settings/api';
import type { AndroidDownloadInfo } from '@/lib/app-downloads-server';
import { isUnsupportedEmbeddedBrowser } from '@/lib/mobile-app';
import {
  buildPwaAssetUrls,
  deriveCompanyMonogram,
  deriveShortName,
  normalizePwaBranding,
} from '@/lib/pwa-branding-shared';
import {
  AndroidChromeDownloadVisual,
  AndroidPermissionsVisual,
  AndroidPlayProtectVisual,
  AndroidUnknownSourceVisual,
  IphoneAddHomeVisual,
  IphoneHomeIconVisual,
  IphoneSafariAddressVisual,
  IphoneShareBarVisual,
  MiniAppIcon,
} from './install-step-visuals';
import {
  detectDeviceCategory,
  detectPreferredPlatform,
  FALLBACK_APP_NAME,
  formatDownloadSize,
  formatPublishedDate,
  isIosNonSafariBrowser,
  resolveAppDisplayName,
  type DownloadPlatformTab,
} from './platform';
import { QrMatrixSvg } from './qr-matrix-svg';

export interface InitialDownloadBranding {
  companyName: string;
  shortName: string;
  monogram: string;
  logoUrl: string | null;
  pwaAppleTouchIconUrl: string;
  live: boolean;
}

interface AppDownloadPageClientProps {
  initialTab: DownloadPlatformTab;
  initialOrigin: string;
  downloadInfo: AndroidDownloadInfo;
  initialBranding: InitialDownloadBranding;
}

type QrTarget = 'page' | 'apk';

export const ANDROID_APP_ICON_URL = '/icons/android-app-icon-512.png';

export function AppDownloadPageClient({
  initialTab,
  initialOrigin,
  downloadInfo,
  initialBranding,
}: AppDownloadPageClientProps) {
  const { data: liveBranding } = useCompanyBranding();
  const [activeTab, setActiveTab] = useState<DownloadPlatformTab>(initialTab);
  const [qrTarget, setQrTarget] = useState<QrTarget>('page');
  const [origin, setOrigin] = useState(initialOrigin);
  const [embeddedWarning, setEmbeddedWarning] = useState<'inapp' | 'ios-non-safari' | null>(null);
  const [copiedKey, setCopiedKey] = useState<string | null>(null);
  const [failedLogoUrl, setFailedLogoUrl] = useState<string | null>(null);
  const userPickedTabRef = useRef(false);

  useEffect(() => {
    setOrigin(window.location.origin);

    const ua = window.navigator.userAgent ?? '';
    const touchPoints = window.navigator.maxTouchPoints ?? 0;

    if (!userPickedTabRef.current) {
      const detected = detectPreferredPlatform(ua, touchPoints);
      setActiveTab(detected);
    }

    if (isUnsupportedEmbeddedBrowser(ua)) {
      setEmbeddedWarning('inapp');
    } else if (isIosNonSafariBrowser(ua, touchPoints)) {
      setEmbeddedWarning('ios-non-safari');
    } else {
      setEmbeddedWarning(null);
    }

    const device = detectDeviceCategory(ua, touchPoints);
    if (device === 'desktop' && downloadInfo.apkDownloadPath) {
      setQrTarget('page');
    }
  }, [downloadInfo.apkDownloadPath]);

  const brandingView = useMemo(() => {
    if (liveBranding) {
      const normalized = normalizePwaBranding(liveBranding);
      const urls = buildPwaAssetUrls(normalized.version);
      const pwaName = resolveAppDisplayName(normalized.shortName, FALLBACK_APP_NAME);
      const companyDisplayName = resolveAppDisplayName(normalized.companyName, FALLBACK_APP_NAME);
      return {
        companyDisplayName,
        pwaAppName: deriveShortName(pwaName),
        monogram: deriveCompanyMonogram(pwaName),
        logoUrl: liveBranding.logoUrl?.trim() || null,
        pwaIconUrl: urls.appleTouchIconUrl,
        hasLiveLogo: Boolean(liveBranding.logoUrl?.trim()),
      };
    }

    const pwaName = initialBranding.live
      ? resolveAppDisplayName(initialBranding.shortName, FALLBACK_APP_NAME)
      : FALLBACK_APP_NAME;
    const companyDisplayName = initialBranding.live
      ? resolveAppDisplayName(initialBranding.companyName, FALLBACK_APP_NAME)
      : FALLBACK_APP_NAME;

    return {
      companyDisplayName,
      pwaAppName: deriveShortName(pwaName),
      monogram: deriveCompanyMonogram(pwaName),
      logoUrl: initialBranding.logoUrl,
      pwaIconUrl: initialBranding.live ? initialBranding.pwaAppleTouchIconUrl : null,
      hasLiveLogo: Boolean(initialBranding.logoUrl || initialBranding.live),
    };
  }, [initialBranding, liveBranding]);

  const candidateLogoUrl = brandingView.logoUrl ?? brandingView.pwaIconUrl ?? ANDROID_APP_ICON_URL;
  const candidatePwaIconUrl = brandingView.pwaIconUrl ?? brandingView.logoUrl;
  const effectiveLogoUrl =
    candidateLogoUrl && candidateLogoUrl !== failedLogoUrl ? candidateLogoUrl : null;
  const effectiveAndroidIconUrl =
    ANDROID_APP_ICON_URL !== failedLogoUrl ? ANDROID_APP_ICON_URL : effectiveLogoUrl;
  const effectivePwaIconUrl =
    candidatePwaIconUrl && candidatePwaIconUrl !== failedLogoUrl ? candidatePwaIconUrl : null;

  const pageUrl = origin ? `${origin}/tai-ung-dung` : '/tai-ung-dung';
  const apkFullUrl =
    downloadInfo.apkDownloadPath && origin
      ? `${origin}${downloadInfo.apkDownloadPath}`
      : (downloadInfo.apkDownloadPath ?? pageUrl);
  const hostDisplay = useMemo(() => {
    try {
      const parsed = new URL(pageUrl);
      return `${parsed.host}/tai-ung-dung`;
    } catch {
      return '/tai-ung-dung';
    }
  }, [pageUrl]);

  const qrValue = qrTarget === 'apk' && downloadInfo.apkDownloadPath ? apkFullUrl : pageUrl;
  const sizeLabel = formatDownloadSize(downloadInfo.sizeBytes);
  const publishedLabel = formatPublishedDate(downloadInfo.publishedAt);
  const androidAppName = FALLBACK_APP_NAME;
  const showCompanySubtitle =
    brandingView.companyDisplayName.toLowerCase() !== androidAppName.toLowerCase();

  const handleSelectTab = (nextTab: DownloadPlatformTab) => {
    userPickedTabRef.current = true;
    setActiveTab(nextTab);
  };

  const copyLink = async (url: string, key: string, message: string) => {
    try {
      if (navigator.clipboard?.writeText) {
        await navigator.clipboard.writeText(url);
      } else {
        const input = document.createElement('textarea');
        input.value = url;
        input.setAttribute('readonly', 'true');
        input.style.position = 'fixed';
        input.style.opacity = '0';
        document.body.appendChild(input);
        input.select();
        document.execCommand('copy');
        document.body.removeChild(input);
      }
      setCopiedKey(key);
      toast.success(message);
      window.setTimeout(() => {
        setCopiedKey((current) => (current === key ? null : current));
      }, 2000);
    } catch {
      toast.error('Không sao chép được liên kết.');
    }
  };

  return (
    <main className="min-h-screen bg-canvas text-ink">
      <div className="mx-auto w-full max-w-2xl px-4 py-5 sm:px-6 sm:py-8">
        <header className="mb-5 flex items-center justify-between gap-3">
          <div className="flex min-w-0 items-center gap-3">
            {effectiveLogoUrl ? (
              <Image
                src={effectiveLogoUrl}
                alt={brandingView.companyDisplayName}
                width={44}
                height={44}
                unoptimized
                onError={() => setFailedLogoUrl(effectiveLogoUrl)}
                className="size-11 shrink-0 rounded-2xl bg-white object-contain ring-1 ring-border"
              />
            ) : (
              <span
                aria-hidden="true"
                className="inline-flex size-11 shrink-0 items-center justify-center rounded-2xl bg-ink text-sm font-bold text-white"
              >
                {brandingView.monogram}
              </span>
            )}
            <div className="min-w-0">
              <h1 className="truncate text-xl font-bold tracking-tight text-ink">Tải ứng dụng</h1>
              <p className="truncate text-[13px] text-ink-muted">
                {brandingView.companyDisplayName}
              </p>
            </div>
          </div>

          <Link
            href="/login"
            className="inline-flex h-10 shrink-0 items-center gap-1.5 rounded-xl border border-border bg-card px-3.5 text-sm font-medium text-ink transition-colors duration-150 hover:bg-canvas motion-reduce:transition-none"
          >
            <ArrowLeft className="size-4 shrink-0" />
            <span>Đăng nhập</span>
          </Link>
        </header>

        {embeddedWarning ? (
          <div
            role="alert"
            className="mb-4 flex flex-col gap-3 rounded-2xl border border-amber-200 bg-amber-50 p-4 text-sm text-amber-950 sm:flex-row sm:items-center sm:justify-between"
          >
            <div className="flex items-start gap-2.5">
              <AlertTriangle className="mt-0.5 size-4 shrink-0 text-amber-700" />
              <p className="leading-snug">
                {embeddedWarning === 'ios-non-safari' ? (
                  <>
                    iPhone cần mở bằng <strong>Safari</strong> để thêm ra Màn hình chính và nhận
                    thông báo.
                  </>
                ) : (
                  <>
                    Đang mở trong ứng dụng khác. Hãy mở link bằng{' '}
                    <strong>{activeTab === 'iphone' ? 'Safari' : 'Chrome'}</strong> để cài đặt ổn
                    định.
                  </>
                )}
              </p>
            </div>
            <button
              type="button"
              onClick={() => void copyLink(pageUrl, 'banner', 'Đã sao chép liên kết trang tải')}
              className="inline-flex h-10 shrink-0 items-center justify-center gap-1.5 rounded-xl bg-amber-900 px-3.5 text-[13px] font-medium text-white transition-opacity duration-150 hover:opacity-90 motion-reduce:transition-none"
            >
              {copiedKey === 'banner' ? (
                <Check className="size-4 shrink-0" />
              ) : (
                <Copy className="size-4 shrink-0" />
              )}
              <span>Sao chép link</span>
            </button>
          </div>
        ) : null}

        <div
          role="tablist"
          aria-label="Chọn hệ điều hành"
          className="mb-4 grid grid-cols-2 rounded-2xl bg-border/70 p-1"
        >
          <button
            type="button"
            role="tab"
            id="tab-android"
            aria-selected={activeTab === 'android'}
            aria-controls="panel-android"
            onClick={() => handleSelectTab('android')}
            className={`inline-flex h-11 items-center justify-center gap-2 rounded-xl text-sm font-semibold transition-colors duration-150 motion-reduce:transition-none ${
              activeTab === 'android'
                ? 'bg-card text-ink shadow-sm'
                : 'text-ink-muted hover:text-ink'
            }`}
          >
            <Smartphone className="size-4 shrink-0" />
            <span>Android</span>
          </button>
          <button
            type="button"
            role="tab"
            id="tab-iphone"
            aria-selected={activeTab === 'iphone'}
            aria-controls="panel-iphone"
            onClick={() => handleSelectTab('iphone')}
            className={`inline-flex h-11 items-center justify-center gap-2 rounded-xl text-sm font-semibold transition-colors duration-150 motion-reduce:transition-none ${
              activeTab === 'iphone'
                ? 'bg-card text-ink shadow-sm'
                : 'text-ink-muted hover:text-ink'
            }`}
          >
            <Smartphone className="size-4 shrink-0" />
            <span>iPhone</span>
          </button>
        </div>

        {activeTab === 'android' ? (
          <section
            id="panel-android"
            role="tabpanel"
            aria-labelledby="tab-android"
            className="card overflow-hidden"
          >
            <div className="p-5 sm:p-6">
              <div className="flex flex-wrap items-start justify-between gap-3">
                <div className="flex min-w-0 items-center gap-3.5">
                  <MiniAppIcon
                    iconUrl={effectiveAndroidIconUrl}
                    monogram={brandingView.monogram}
                    alt={androidAppName}
                    sizeClass="size-12"
                    pixelSize={48}
                    fit="cover"
                  />
                  <div className="min-w-0">
                    <div className="flex flex-wrap items-center gap-2">
                      <h2 className="text-lg font-bold tracking-tight text-ink">
                        {androidAppName}
                      </h2>
                      <span className="inline-flex items-center rounded-full bg-canvas px-2.5 py-0.5 text-[13px] font-medium tabular-nums text-ink-muted">
                        v{downloadInfo.latestVersion}
                      </span>
                    </div>
                    <p className="mt-1 text-[13px] tabular-nums text-ink-muted">
                      {[
                        showCompanySubtitle ? brandingView.companyDisplayName : null,
                        sizeLabel || null,
                        'Android 8.0+',
                        publishedLabel ? `Cập nhật ${publishedLabel}` : null,
                      ]
                        .filter(Boolean)
                        .join(' · ')}
                    </p>
                  </div>
                </div>
              </div>

              <div className="mt-4 flex flex-col gap-2.5 sm:flex-row sm:items-center">
                {downloadInfo.available && downloadInfo.apkDownloadPath ? (
                  <a
                    href={downloadInfo.apkDownloadPath}
                    download={downloadInfo.apkFileName ?? undefined}
                    className="inline-flex h-12 w-full items-center justify-center gap-2 rounded-xl bg-ink px-5 text-sm font-semibold text-white transition-opacity duration-150 hover:opacity-90 motion-reduce:transition-none sm:w-auto"
                  >
                    <Download className="size-4 shrink-0" />
                    <span>Tải file APK</span>
                  </a>
                ) : (
                  <button
                    type="button"
                    disabled
                    className="inline-flex h-12 w-full cursor-not-allowed items-center justify-center gap-2 rounded-xl bg-ink/40 px-5 text-sm font-semibold text-white sm:w-auto"
                  >
                    <Download className="size-4 shrink-0" />
                    <span>Chưa có file APK</span>
                  </button>
                )}

                <button
                  type="button"
                  onClick={() =>
                    void copyLink(
                      downloadInfo.apkDownloadPath ? apkFullUrl : pageUrl,
                      'android-link',
                      'Đã sao chép liên kết tải APK',
                    )
                  }
                  className="inline-flex h-12 w-full items-center justify-center gap-2 rounded-xl bg-canvas px-4 text-sm font-medium text-ink transition-colors duration-150 hover:bg-border/70 motion-reduce:transition-none sm:w-auto"
                >
                  {copiedKey === 'android-link' ? (
                    <Check className="size-4 shrink-0 text-emerald-700" />
                  ) : (
                    <Copy className="size-4 shrink-0" />
                  )}
                  <span>Sao chép link</span>
                </button>
              </div>
            </div>

            <div className="border-t border-border p-5 sm:p-6">
              <div className="flex flex-col items-start gap-4 sm:flex-row sm:items-center">
                <QrMatrixSvg
                  value={qrValue}
                  size={144}
                  label={
                    qrTarget === 'apk'
                      ? `Mã QR tải trực tiếp ${androidAppName} APK`
                      : `Mã QR mở trang tải ${androidAppName}`
                  }
                />
                <div className="min-w-0 flex-1 space-y-2.5">
                  <div>
                    <h3 className="text-sm font-semibold text-ink">Quét mã QR bằng điện thoại</h3>
                    <p className="mt-0.5 text-[13px] text-ink-muted">
                      {qrTarget === 'apk'
                        ? 'Quét để tải thẳng tệp cài đặt APK mới nhất.'
                        : 'Quét để mở trang tải này trên điện thoại.'}
                    </p>
                  </div>

                  {downloadInfo.available && downloadInfo.apkDownloadPath ? (
                    <fieldset
                      aria-label="Chọn đích mã QR"
                      className="inline-flex rounded-xl bg-canvas p-1"
                    >
                      <button
                        type="button"
                        onClick={() => setQrTarget('page')}
                        aria-pressed={qrTarget === 'page'}
                        className={`h-9 rounded-lg px-3 text-[13px] font-medium transition-colors duration-150 motion-reduce:transition-none ${
                          qrTarget === 'page'
                            ? 'bg-card text-ink shadow-sm'
                            : 'text-ink-muted hover:text-ink'
                        }`}
                      >
                        Trang tải
                      </button>
                      <button
                        type="button"
                        onClick={() => setQrTarget('apk')}
                        aria-pressed={qrTarget === 'apk'}
                        className={`h-9 rounded-lg px-3 text-[13px] font-medium transition-colors duration-150 motion-reduce:transition-none ${
                          qrTarget === 'apk'
                            ? 'bg-card text-ink shadow-sm'
                            : 'text-ink-muted hover:text-ink'
                        }`}
                      >
                        File APK
                      </button>
                    </fieldset>
                  ) : null}
                </div>
              </div>
            </div>

            <div className="border-t border-border p-5 sm:p-6">
              <h3 className="text-base font-semibold text-ink">Cách cài đặt trên Android</h3>
              <ol className="mt-4 divide-y divide-border">
                <li className="pb-4">
                  <div className="flex items-start gap-3">
                    <span className="mt-0.5 inline-flex size-6 shrink-0 items-center justify-center rounded-full bg-ink text-[13px] font-semibold tabular-nums text-white">
                      1
                    </span>
                    <div className="min-w-0 flex-1">
                      <p className="text-sm font-semibold text-ink">Tải file APK</p>
                      <p className="mt-0.5 text-[13px] leading-relaxed text-ink-muted">
                        Chạm <strong>Tải file APK</strong>. Nếu Chrome cảnh báo tệp có thể gây hại,
                        chọn <strong>Vẫn tải xuống</strong>.
                      </p>
                      <AndroidChromeDownloadVisual />
                    </div>
                  </div>
                </li>

                <li className="py-4">
                  <div className="flex items-start gap-3">
                    <span className="mt-0.5 inline-flex size-6 shrink-0 items-center justify-center rounded-full bg-ink text-[13px] font-semibold tabular-nums text-white">
                      2
                    </span>
                    <div className="min-w-0 flex-1">
                      <p className="text-sm font-semibold text-ink">
                        Cho phép nguồn không xác định
                      </p>
                      <p className="mt-0.5 text-[13px] leading-relaxed text-ink-muted">
                        Mở file vừa tải → chọn <strong>Cài đặt</strong> → bật{' '}
                        <strong>Cho phép từ nguồn này</strong> → quay lại bấm{' '}
                        <strong>Cài đặt</strong>.
                      </p>
                      <AndroidUnknownSourceVisual />
                    </div>
                  </div>
                </li>

                <li className="py-4">
                  <div className="flex items-start gap-3">
                    <span className="mt-0.5 inline-flex size-6 shrink-0 items-center justify-center rounded-full bg-ink text-[13px] font-semibold tabular-nums text-white">
                      3
                    </span>
                    <div className="min-w-0 flex-1">
                      <p className="text-sm font-semibold text-ink">
                        Bỏ qua cảnh báo Google Play Protect
                      </p>
                      <p className="mt-0.5 text-[13px] leading-relaxed text-ink-muted">
                        Khi hiện bảng Play Protect, bấm chữ nhỏ{' '}
                        <strong>Cài đặt mà không quét</strong>, không bấm{' '}
                        <strong>Quét ứng dụng</strong>.
                      </p>
                      <AndroidPlayProtectVisual />

                      <details className="group mt-3 rounded-xl bg-canvas px-3.5 py-2.5 text-[13px]">
                        <summary className="flex cursor-pointer list-none items-center justify-between gap-2 font-medium text-ink">
                          <span>Không thấy dòng trên? (Tắt tạm 20 giây)</span>
                          <ChevronDown className="size-4 shrink-0 text-ink-muted transition-transform duration-150 group-open:rotate-180 motion-reduce:transition-none" />
                        </summary>
                        <p className="mt-2 leading-relaxed text-ink-muted">
                          Mở <strong>CH Play</strong> → chạm ảnh đại diện góc trên phải →{' '}
                          <strong>Play Protect</strong> → biểu tượng <strong>Bánh răng</strong> →
                          tắt tạm <strong>Quét ứng dụng bằng Play Protect</strong> → quay lại cài
                          file APK → bật lại Play Protect sau khi cài xong.
                        </p>
                      </details>
                    </div>
                  </div>
                </li>

                <li className="pt-4">
                  <div className="flex items-start gap-3">
                    <span className="mt-0.5 inline-flex size-6 shrink-0 items-center justify-center rounded-full bg-ink text-[13px] font-semibold tabular-nums text-white">
                      4
                    </span>
                    <div className="min-w-0 flex-1">
                      <p className="text-sm font-semibold text-ink">Mở app và bật quyền lần đầu</p>
                      <p className="mt-0.5 text-[13px] leading-relaxed text-ink-muted">
                        Mở <strong>{androidAppName}</strong>, cấp quyền <strong>Thông báo</strong>,{' '}
                        <strong>Camera</strong>, <strong>Vị trí</strong>. Máy Xiaomi/Oppo/Vivo nên
                        tắt tiết kiệm pin để nhận nhắc chấm công.
                      </p>
                      <AndroidPermissionsVisual />

                      <details className="group mt-3 rounded-xl bg-canvas px-3.5 py-2.5 text-[13px]">
                        <summary className="flex cursor-pointer list-none items-center justify-between gap-2 font-medium text-ink">
                          <span>Android 13+ báo Cài đặt bị hạn chế?</span>
                          <ChevronDown className="size-4 shrink-0 text-ink-muted transition-transform duration-150 group-open:rotate-180 motion-reduce:transition-none" />
                        </summary>
                        <p className="mt-2 leading-relaxed text-ink-muted">
                          Vào <strong>Cài đặt</strong> → <strong>Ứng dụng</strong> →{' '}
                          <strong>{androidAppName}</strong> → chạm biểu tượng <strong>⋮</strong> góc
                          trên phải → chọn <strong>Cho phép cài đặt bị hạn chế</strong>.
                        </p>
                      </details>
                    </div>
                  </div>
                </li>
              </ol>
            </div>
          </section>
        ) : (
          <section
            id="panel-iphone"
            role="tabpanel"
            aria-labelledby="tab-iphone"
            className="card overflow-hidden"
          >
            <div className="p-5 sm:p-6">
              <p className="text-sm leading-relaxed text-ink-muted">
                iPhone dùng ứng dụng web trên Safari — tự cập nhật, không cần App Store, nhận thông
                báo từ iOS 16.4+.
              </p>

              <div className="mt-4 flex flex-col gap-3 rounded-2xl bg-canvas p-4 sm:flex-row sm:items-center sm:justify-between">
                <div className="flex min-w-0 items-center gap-3">
                  <MiniAppIcon
                    iconUrl={effectivePwaIconUrl}
                    monogram={brandingView.monogram}
                    alt={brandingView.pwaAppName}
                    sizeClass="size-12"
                  />
                  <div className="min-w-0">
                    <p className="truncate text-base font-bold text-ink">
                      {brandingView.pwaAppName}
                    </p>
                    <p className="truncate text-[13px] text-ink-muted">
                      Biểu tượng sẽ xuất hiện trên Màn hình chính
                    </p>
                  </div>
                </div>

                <button
                  type="button"
                  onClick={() =>
                    void copyLink(pageUrl, 'iphone-link', 'Đã sao chép liên kết để mở trên Safari')
                  }
                  className="inline-flex h-11 shrink-0 items-center justify-center gap-2 rounded-xl bg-ink px-4 text-sm font-semibold text-white transition-opacity duration-150 hover:opacity-90 motion-reduce:transition-none"
                >
                  {copiedKey === 'iphone-link' ? (
                    <Check className="size-4 shrink-0" />
                  ) : (
                    <Copy className="size-4 shrink-0" />
                  )}
                  <span>Sao chép link</span>
                </button>
              </div>
            </div>

            <div className="border-t border-border p-5 sm:p-6">
              <h2 className="text-base font-semibold text-ink">Thêm vào Màn hình chính</h2>
              <ol className="mt-4 divide-y divide-border">
                <li className="pb-4">
                  <div className="flex items-start gap-3">
                    <span className="mt-0.5 inline-flex size-6 shrink-0 items-center justify-center rounded-full bg-ink text-[13px] font-semibold tabular-nums text-white">
                      1
                    </span>
                    <div className="min-w-0 flex-1">
                      <p className="text-sm font-semibold text-ink">Mở trang bằng Safari</p>
                      <p className="mt-0.5 text-[13px] leading-relaxed text-ink-muted">
                        Dùng trình duyệt <strong>Safari</strong> (không mở bằng Zalo hoặc Chrome).
                      </p>
                      <IphoneSafariAddressVisual hostLabel={hostDisplay} />
                    </div>
                  </div>
                </li>

                <li className="py-4">
                  <div className="flex items-start gap-3">
                    <span className="mt-0.5 inline-flex size-6 shrink-0 items-center justify-center rounded-full bg-ink text-[13px] font-semibold tabular-nums text-white">
                      2
                    </span>
                    <div className="min-w-0 flex-1">
                      <p className="text-sm font-semibold text-ink">Chạm nút Chia sẻ</p>
                      <p className="mt-0.5 text-[13px] leading-relaxed text-ink-muted">
                        Bấm biểu tượng <strong>Chia sẻ</strong> (hình vuông mũi tên lên) ở giữa
                        thanh dưới cùng.
                      </p>
                      <IphoneShareBarVisual />
                    </div>
                  </div>
                </li>

                <li className="py-4">
                  <div className="flex items-start gap-3">
                    <span className="mt-0.5 inline-flex size-6 shrink-0 items-center justify-center rounded-full bg-ink text-[13px] font-semibold tabular-nums text-white">
                      3
                    </span>
                    <div className="min-w-0 flex-1">
                      <p className="text-sm font-semibold text-ink">Thêm vào Màn hình chính</p>
                      <p className="mt-0.5 text-[13px] leading-relaxed text-ink-muted">
                        Kéo xuống chọn <strong>Thêm vào Màn hình chính</strong> → bấm{' '}
                        <strong>Thêm</strong> ở góc trên phải.
                      </p>
                      <IphoneAddHomeVisual />
                    </div>
                  </div>
                </li>

                <li className="pt-4">
                  <div className="flex items-start gap-3">
                    <span className="mt-0.5 inline-flex size-6 shrink-0 items-center justify-center rounded-full bg-ink text-[13px] font-semibold tabular-nums text-white">
                      4
                    </span>
                    <div className="min-w-0 flex-1">
                      <p className="text-sm font-semibold text-ink">Mở app và bật thông báo</p>
                      <p className="mt-0.5 text-[13px] leading-relaxed text-ink-muted">
                        Mở biểu tượng <strong>{brandingView.pwaAppName}</strong> ngoài màn hình
                        chính, đăng nhập rồi bấm <strong>Bật thông báo</strong>.
                      </p>
                      <IphoneHomeIconVisual
                        iconUrl={effectivePwaIconUrl}
                        monogram={brandingView.monogram}
                        appName={brandingView.pwaAppName}
                      />
                    </div>
                  </div>
                </li>
              </ol>
            </div>
          </section>
        )}
      </div>
    </main>
  );
}
