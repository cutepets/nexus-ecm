import { beforeEach, describe, expect, it, vi } from 'vitest';

const useQueryMock = vi.fn();
const useMutationMock = vi.fn();
const setQueryDataMock = vi.fn();
const invalidateQueriesMock = vi.fn();

vi.mock('@tanstack/react-query', () => ({
  useQuery: (options: unknown) => {
    useQueryMock(options);
    return options;
  },
  useMutation: (options: unknown) => {
    useMutationMock(options);
    return options;
  },
  useQueryClient: () => ({
    setQueryData: setQueryDataMock,
    invalidateQueries: invalidateQueriesMock,
  }),
}));

vi.mock('@/lib/api-client', () => ({
  api: {
    get: vi.fn(),
    put: vi.fn(),
    patch: vi.fn(),
    post: vi.fn(),
  },
  resolveClientApiBaseUrl: () => 'http://localhost:4100/api/v1',
}));

import { useCompanyBranding, useUpdateCompanySetting } from '@/features/settings/api';
import { useMyProfile, useUpdateMyProfile } from './self-profile';

describe('Brand & Profile query caching and invalidation', () => {
  beforeEach(() => {
    useQueryMock.mockClear();
    useMutationMock.mockClear();
    setQueryDataMock.mockClear();
    invalidateQueriesMock.mockClear();
  });

  it('configures useCompanyBranding with 30m staleTime and disables window-focus refetch', () => {
    useCompanyBranding();
    expect(useQueryMock).toHaveBeenCalledWith(
      expect.objectContaining({
        queryKey: ['settings', 'branding'],
        staleTime: 30 * 60_000,
        refetchOnWindowFocus: false,
      }),
    );
  });

  it('updates branding cache immediately when company settings/logo change', () => {
    const mutation = useUpdateCompanySetting() as unknown as {
      onSuccess: (setting: {
        companyName: string;
        logoUrl: string | null;
        shareImageUrl: string | null;
      }) => void;
    };
    const updated = {
      companyName: 'Cutepets',
      logoUrl: 'http://localhost:4100/api/v1/storage/download?key=company%2Fbrand%2Fnew.jpg',
      shareImageUrl: null,
    };
    mutation.onSuccess(updated);
    expect(setQueryDataMock).toHaveBeenCalledWith(['settings', 'branding'], updated);
  });

  it('configures useMyProfile with 5m staleTime and disables window-focus refetch', () => {
    useMyProfile();
    expect(useQueryMock).toHaveBeenCalledWith(
      expect.objectContaining({
        queryKey: ['my-profile'],
        staleTime: 5 * 60_000,
        refetchOnWindowFocus: false,
      }),
    );
  });

  it('updates my-profile cache immediately when user updates profile/avatar', () => {
    const mutation = useUpdateMyProfile() as unknown as {
      onSuccess: (profile: { id: string; avatarUrl: string | null }) => void;
    };
    const updatedProfile = {
      id: 'u1',
      avatarUrl: 'http://localhost:4100/api/v1/storage/download?key=avatars%2Fu1%2Fnew.jpg',
    };
    mutation.onSuccess(updatedProfile);
    expect(setQueryDataMock).toHaveBeenCalledWith(['my-profile'], updatedProfile);
  });
});
