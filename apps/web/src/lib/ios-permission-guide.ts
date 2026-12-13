import { isRunningInNativeAndroidApp } from '@/lib/mobile-app';

export type IosGuidePermissionKind = 'location' | 'camera';
export type WebPermissionQueryState = 'granted' | 'prompt' | 'denied' | 'unsupported';

export interface IosPermissionGuideContent {
  title: string;
  summary: string;
  steps: string[];
}

const IOS_DEVICE_REGEX = /\b(?:iPhone|iPad|iPod)\b/i;

export function isIosDevice(userAgent: string, maxTouchPoints = 0): boolean {
  if (!userAgent) return false;
  if (IOS_DEVICE_REGEX.test(userAgent)) return true;
  return /Macintosh/i.test(userAgent) && maxTouchPoints > 1;
}

export function isIosWebEnvironment(): boolean {
  if (typeof window === 'undefined') return false;
  if (isRunningInNativeAndroidApp()) return false;
  const ua = window.navigator.userAgent ?? '';
  const touchPoints = window.navigator.maxTouchPoints ?? 0;
  return isIosDevice(ua, touchPoints);
}

export function isStandalonePwaMode(): boolean {
  if (typeof window === 'undefined') return false;
  const mediaStandalone = Boolean(window.matchMedia?.('(display-mode: standalone)')?.matches);
  const iosStandalone = Boolean(
    (window.navigator as Navigator & { standalone?: boolean }).standalone === true,
  );
  return mediaStandalone || iosStandalone;
}

export async function queryWebPermissionState(
  name: 'geolocation' | 'camera',
): Promise<WebPermissionQueryState> {
  if (typeof navigator === 'undefined' || !navigator.permissions?.query) {
    return 'unsupported';
  }
  try {
    const status = await navigator.permissions.query({
      name: name as PermissionName,
    });
    if (status.state === 'granted' || status.state === 'prompt' || status.state === 'denied') {
      return status.state;
    }
    return 'unsupported';
  } catch {
    return 'unsupported';
  }
}

export function isCameraPermissionDeniedError(error: unknown): boolean {
  if (!error) return false;
  if (typeof error === 'string') {
    return /quyền\s*(truy\s*cập\s*)?camera|notallowederror|permission\s*denied/i.test(error);
  }
  const name =
    error instanceof Error
      ? error.name
      : typeof error === 'object' && 'name' in error
        ? String((error as { name?: unknown }).name ?? '')
        : '';
  if (name === 'NotAllowedError' || name === 'PermissionDeniedError' || name === 'SecurityError') {
    return true;
  }
  const message =
    error instanceof Error
      ? error.message
      : typeof error === 'object' && 'message' in error
        ? String((error as { message?: unknown }).message ?? '')
        : '';
  return /quyền\s*(truy\s*cập\s*)?camera|permission\s*denied/i.test(message);
}

export function isLocationPermissionDeniedError(error: unknown): boolean {
  if (!error) return false;
  if (typeof error === 'string') {
    return /quyền\s*(truy\s*cập\s*)?vị\s*trí|permission\s*denied/i.test(error);
  }
  if (typeof error === 'object' && 'code' in error) {
    const code = (error as { code?: unknown }).code;
    if (code === 1 || code === 'PERMISSION_DENIED') return true;
  }
  const message =
    error instanceof Error
      ? error.message
      : typeof error === 'object' && 'message' in error
        ? String((error as { message?: unknown }).message ?? '')
        : '';
  return /quyền\s*(truy\s*cập\s*)?vị\s*trí|permission\s*denied/i.test(message);
}

export function getIosPermissionGuideContent(
  permission: IosGuidePermissionKind,
  isStandalonePwa: boolean,
): IosPermissionGuideContent {
  if (permission === 'location') {
    if (isStandalonePwa) {
      return {
        title: 'Bật lại quyền Vị trí trên iPhone',
        summary: 'iPhone không tự hỏi lại sau khi đã từ chối Vị trí.',
        steps: [
          'Mở Cài đặt → Quyền riêng tư & Bảo mật → Dịch vụ định vị → bật Dịch vụ định vị, chọn Trang web Safari → Khi dùng ứng dụng.',
          'Mở Cài đặt → Safari → Vị trí → chọn Hỏi hoặc Cho phép.',
          'Nếu ứng dụng ngoài Màn hình chính vẫn bị chặn: xóa biểu tượng ứng dụng, mở lại trang bằng Safari (chạm aA → Cài đặt trang web → Vị trí → Cho phép) rồi Thêm vào Màn hình chính lại.',
        ],
      };
    }

    return {
      title: 'Bật lại quyền Vị trí trên Safari',
      summary: 'Safari không tự hỏi lại sau khi đã từ chối Vị trí.',
      steps: [
        'Trên thanh địa chỉ Safari, chạm nút aA (hoặc biểu tượng trang) → Cài đặt trang web → Vị trí → chọn Hỏi hoặc Cho phép.',
        'Hoặc mở Cài đặt → Safari → Vị trí → chọn Hỏi hoặc Cho phép.',
        'Kiểm tra Cài đặt → Quyền riêng tư & Bảo mật → Dịch vụ định vị → Trang web Safari → chọn Khi dùng ứng dụng.',
      ],
    };
  }

  if (isStandalonePwa) {
    return {
      title: 'Bật lại quyền Camera trên iPhone',
      summary: 'iPhone không tự hỏi lại sau khi đã từ chối Camera.',
      steps: [
        'Mở Cài đặt → Safari → Camera → chọn Hỏi hoặc Cho phép.',
        'Mở trang bằng Safari, chạm nút aA → Cài đặt trang web → Camera → chọn Cho phép.',
        'Nếu ứng dụng ngoài Màn hình chính vẫn không mở được camera: xóa biểu tượng ứng dụng rồi thêm lại từ Safari.',
      ],
    };
  }

  return {
    title: 'Bật lại quyền Camera trên Safari',
    summary: 'Safari không tự hỏi lại sau khi đã từ chối Camera.',
    steps: [
      'Trên thanh địa chỉ Safari, chạm nút aA (hoặc biểu tượng trang) → Cài đặt trang web → Camera → chọn Hỏi hoặc Cho phép.',
      'Hoặc mở Cài đặt → Safari → Camera → chọn Hỏi hoặc Cho phép.',
    ],
  };
}
