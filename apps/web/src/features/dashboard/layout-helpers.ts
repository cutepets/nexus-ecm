import type { AuthUser } from '@nexus/shared';

export const DASHBOARD_DB_HEALTH_QUERY_OPTIONS = {
  retry: 0,
  staleTime: 60_000,
  refetchInterval: 2 * 60_000,
  refetchIntervalInBackground: false,
  refetchOnWindowFocus: false,
} as const;

export const DASHBOARD_AUTH_ME_QUERY_OPTIONS = {
  retry: false,
  staleTime: 3 * 60_000,
  refetchInterval: 5 * 60_000,
  refetchIntervalInBackground: false,
  refetchOnWindowFocus: false,
} as const;

export function shouldWarmupAttendanceLocation(pathname: string | null | undefined): boolean {
  return Boolean(pathname?.startsWith('/dashboard/cham-cong'));
}

/**
 * Guard `<img src>` / `<AvatarImage src>` against raw storage keys like `avatars/...`
 * returned by `/auth/me` before `/users/me/profile` supplies signed URLs.
 */
export function isRenderableImageUrl(value: string | null | undefined): value is string {
  if (!value) return false;
  const trimmed = value.trim();
  if (!trimmed) return false;
  return /^(https?:\/\/|\/|data:|blob:)/i.test(trimmed);
}

/**
 * Merge `/auth/me` payload into the stored auth user without clobbering signed
 * avatar URLs fetched via `/users/me/profile` with unsigned storage keys.
 */
export function mergeSyncedAuthUser(current: AuthUser | null, incoming: AuthUser): AuthUser {
  if (!current || current.id !== incoming.id) return incoming;
  const avatarUrl =
    incoming.avatarUrl &&
    !isRenderableImageUrl(incoming.avatarUrl) &&
    isRenderableImageUrl(current.avatarUrl)
      ? current.avatarUrl
      : incoming.avatarUrl;
  const avatarCropUrl =
    incoming.avatarCropUrl &&
    !isRenderableImageUrl(incoming.avatarCropUrl) &&
    isRenderableImageUrl(current.avatarCropUrl)
      ? current.avatarCropUrl
      : incoming.avatarCropUrl;

  if (avatarUrl === incoming.avatarUrl && avatarCropUrl === incoming.avatarCropUrl) {
    return incoming;
  }
  return {
    ...incoming,
    avatarUrl,
    avatarCropUrl,
  };
}
