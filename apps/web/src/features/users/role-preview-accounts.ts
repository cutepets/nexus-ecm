'use client';

import { useQuery } from '@tanstack/react-query';
import { api } from '@/lib/api-client';
import type { RolePreviewAccount } from '@/stores/role-preview';
import type { SelfProfile } from './self-profile';

/** Accounts the real Admin can view as; always requested with real Admin credentials. */
export function useRolePreviewAccounts(enabled: boolean) {
  return useQuery({
    queryKey: ['role-preview', 'accounts'],
    queryFn: async () =>
      (
        await api.get<RolePreviewAccount[]>('/users/role-preview/accounts', {
          skipRolePreview: true,
        })
      ).data,
    enabled,
    staleTime: 60_000,
  });
}

/** The real Admin's own profile, unaffected by the active preview. */
export function useRolePreviewOwner(enabled: boolean) {
  return useQuery({
    queryKey: ['role-preview', 'owner'],
    queryFn: async () => (await api.get<SelfProfile>('/users/me', { skipRolePreview: true })).data,
    enabled,
    staleTime: 5 * 60_000,
  });
}
