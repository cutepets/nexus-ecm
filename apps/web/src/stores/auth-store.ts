'use client';

import { create } from 'zustand';
import { createJSONStorage, persist, type StateStorage } from 'zustand/middleware';
import type { AuthUser } from '@nexus/shared';
import {
  buildEffectiveAuthUser,
  clearStoredRolePreview,
  getAccountPreviewRole,
  isRealAdminUser,
  readStoredRolePreviewState,
  writeStoredRolePreview,
  type EffectiveAuthUser,
  type RolePreviewAccount,
  type RolePreviewBranch,
  type RolePreviewMode,
} from '@/stores/role-preview';

const AUTH_STORAGE_KEY = 'nexus-auth';
const AUTH_CHANNEL_KEY = 'nexus-auth-sync';

type AuthSyncMessage =
  | { type: 'tokens'; accessToken: string; refreshToken: string }
  | { type: 'clear' };

let authChannel: BroadcastChannel | null = null;

function getAuthChannel() {
  if (typeof window === 'undefined' || typeof BroadcastChannel === 'undefined') return null;
  authChannel ??= new BroadcastChannel(AUTH_CHANNEL_KEY);
  return authChannel;
}

/**
 * Keeps a normal session in sessionStorage and only uses localStorage when the
 * user explicitly opts in to remembering this device.  The returned state is
 * still JSON-compatible with Zustand's persist middleware.
 */
const authStorage: StateStorage = {
  getItem: (name) => {
    if (typeof window === 'undefined') return null;
    return window.localStorage.getItem(name) ?? window.sessionStorage.getItem(name);
  },
  setItem: (name, value) => {
    if (typeof window === 'undefined') return;
    const persisted = JSON.parse(value) as { state?: { rememberMe?: boolean } };
    const target = persisted.state?.rememberMe ? window.localStorage : window.sessionStorage;
    const other = persisted.state?.rememberMe ? window.sessionStorage : window.localStorage;
    other.removeItem(name);
    target.setItem(name, value);
  },
  removeItem: (name) => {
    if (typeof window === 'undefined') return;
    window.localStorage.removeItem(name);
    window.sessionStorage.removeItem(name);
  },
};

function normalizeBranch(branch?: RolePreviewBranch | null): {
  id: string | null;
  name: string | null;
} {
  const id = typeof branch?.id === 'string' && branch.id.trim() ? branch.id.trim() : null;
  const name =
    id && typeof branch?.name === 'string' && branch.name.trim() ? branch.name.trim() : null;
  return { id, name };
}

interface AuthState {
  /** Effective user reflected across navigation, RBAC, and screens (respects role preview). */
  user: EffectiveAuthUser | null;
  /** Original authenticated user from `/auth/login` or `/auth/me` (never downgraded by preview). */
  realUser: AuthUser | null;
  /** Active role preview mode (only effective when `realUser` is an Admin). */
  viewAsRole: RolePreviewMode;
  /** Selected branch id when previewing MANAGER / STAFF. */
  viewAsBranchId: string | null;
  /** Selected branch display name when previewing MANAGER / STAFF. */
  viewAsBranchName: string | null;
  /** Specific person being viewed; null when previewing a generic role. */
  viewAsAccount: RolePreviewAccount | null;
  accessToken: string | null;
  refreshToken: string | null;
  rememberMe: boolean;
  setAuth: (
    data: { user: AuthUser; accessToken: string; refreshToken: string },
    rememberMe?: boolean,
  ) => void;
  setTokens: (tokens: { accessToken: string; refreshToken: string }) => void;
  setMustChangePassword: (required: boolean) => void;
  setViewAsRole: (role: RolePreviewMode, branch?: RolePreviewBranch | null) => void;
  setViewAsBranch: (branch: RolePreviewBranch | null) => void;
  setViewAsAccount: (account: RolePreviewAccount) => void;
  resetViewAsRole: () => void;
  clear: () => void;
  hasPermission: (permission: string) => boolean;
}

interface PersistedAuthSlice {
  user: AuthUser | null;
  accessToken: string | null;
  refreshToken: string | null;
  rememberMe: boolean;
}

function createStoreHasPermission(): (permission: string) => boolean {
  return (permission: string) => {
    const user = useAuthStore.getState().user;
    if (!user) return false;
    if (isRealAdminUser(user)) return true;
    return user.permissions.includes(permission);
  };
}

export const useAuthStore = create<AuthState>()(
  persist(
    (set, get) => ({
      user: null,
      realUser: null,
      viewAsRole: 'ADMIN',
      viewAsBranchId: null,
      viewAsBranchName: null,
      viewAsAccount: null,
      accessToken: null,
      refreshToken: null,
      rememberMe: false,
      setAuth: ({ user, accessToken, refreshToken }, rememberMe = get().rememberMe) => {
        const current = get();
        const isNewSession =
          !current.realUser ||
          current.realUser.id !== user.id ||
          current.accessToken !== accessToken;
        const nextViewAsRole: RolePreviewMode =
          !isNewSession && isRealAdminUser(user) ? current.viewAsRole : 'ADMIN';
        const nextBranchId = nextViewAsRole === 'ADMIN' ? null : current.viewAsBranchId;
        const nextBranchName = nextViewAsRole === 'ADMIN' ? null : current.viewAsBranchName;
        const nextAccount = nextViewAsRole === 'ADMIN' ? null : current.viewAsAccount;

        if (nextViewAsRole === 'ADMIN') {
          clearStoredRolePreview();
        } else {
          writeStoredRolePreview(
            user.id,
            nextViewAsRole,
            { id: nextBranchId, name: nextBranchName },
            nextAccount,
          );
        }
        const effectiveUser = buildEffectiveAuthUser(
          user,
          nextViewAsRole,
          nextBranchId,
          nextAccount,
        );
        set({
          realUser: user,
          viewAsRole: nextViewAsRole,
          viewAsBranchId: nextBranchId,
          viewAsBranchName: nextBranchName,
          viewAsAccount: nextAccount,
          user: effectiveUser,
          accessToken,
          refreshToken,
          rememberMe,
          hasPermission: createStoreHasPermission(),
        });
      },
      setTokens: ({ accessToken, refreshToken }) => {
        set({ accessToken, refreshToken });
        getAuthChannel()?.postMessage({
          type: 'tokens',
          accessToken,
          refreshToken,
        } satisfies AuthSyncMessage);
      },
      setMustChangePassword: (required) =>
        set((state) => {
          const baseRealUser = state.realUser ?? state.user;
          if (!baseRealUser) return state;
          const nextRealUser: AuthUser = {
            ...baseRealUser,
            mustChangePassword: required,
            ...(required ? {} : { passwordExpired: false }),
          };
          return {
            realUser: nextRealUser,
            user: buildEffectiveAuthUser(
              nextRealUser,
              state.viewAsRole,
              state.viewAsBranchId,
              state.viewAsAccount,
            ),
            hasPermission: createStoreHasPermission(),
          };
        }),
      setViewAsRole: (role, branch) => {
        const current = get();
        const baseRealUser = current.realUser ?? current.user;
        if (!isRealAdminUser(baseRealUser)) {
          if (
            current.viewAsRole !== 'ADMIN' ||
            current.viewAsBranchId ||
            current.viewAsBranchName
          ) {
            clearStoredRolePreview();
            set({
              viewAsRole: 'ADMIN',
              viewAsBranchId: null,
              viewAsBranchName: null,
              viewAsAccount: null,
              hasPermission: createStoreHasPermission(),
            });
          }
          return;
        }
        if (role === 'ADMIN') {
          clearStoredRolePreview();
          set({
            realUser: baseRealUser,
            viewAsRole: 'ADMIN',
            viewAsBranchId: null,
            viewAsBranchName: null,
            viewAsAccount: null,
            user: buildEffectiveAuthUser(baseRealUser, 'ADMIN', null),
            hasPermission: createStoreHasPermission(),
          });
          return;
        }

        const resolvedBranch =
          branch !== undefined
            ? normalizeBranch(branch)
            : role === 'MANAGER'
              ? { id: null, name: null }
              : { id: current.viewAsBranchId, name: current.viewAsBranchName };

        writeStoredRolePreview(baseRealUser?.id, role, resolvedBranch);
        set({
          realUser: baseRealUser,
          viewAsRole: role,
          viewAsBranchId: resolvedBranch.id,
          viewAsBranchName: resolvedBranch.name,
          viewAsAccount: null,
          user: buildEffectiveAuthUser(baseRealUser, role, resolvedBranch.id),
          hasPermission: createStoreHasPermission(),
        });
      },
      setViewAsBranch: (branch) => {
        const current = get();
        const baseRealUser = current.realUser ?? current.user;
        if (
          !isRealAdminUser(baseRealUser) ||
          current.viewAsRole === 'ADMIN' ||
          current.viewAsAccount
        )
          return;

        const resolvedBranch = normalizeBranch(branch);
        writeStoredRolePreview(baseRealUser?.id, current.viewAsRole, resolvedBranch);
        set({
          realUser: baseRealUser,
          viewAsBranchId: resolvedBranch.id,
          viewAsBranchName: resolvedBranch.name,
          user: buildEffectiveAuthUser(baseRealUser, current.viewAsRole, resolvedBranch.id),
          hasPermission: createStoreHasPermission(),
        });
      },
      setViewAsAccount: (account) => {
        const current = get();
        const baseRealUser = current.realUser ?? current.user;
        if (!isRealAdminUser(baseRealUser)) return;
        const role = getAccountPreviewRole(account);
        writeStoredRolePreview(baseRealUser?.id, role, null, account);
        set({
          realUser: baseRealUser,
          viewAsRole: role,
          viewAsBranchId: null,
          viewAsBranchName: null,
          viewAsAccount: account,
          user: buildEffectiveAuthUser(baseRealUser, role, null, account),
          hasPermission: createStoreHasPermission(),
        });
      },
      resetViewAsRole: () => {
        get().setViewAsRole('ADMIN');
      },
      clear: () => {
        clearStoredRolePreview();
        set({
          realUser: null,
          user: null,
          viewAsRole: 'ADMIN',
          viewAsBranchId: null,
          viewAsBranchName: null,
          viewAsAccount: null,
          accessToken: null,
          refreshToken: null,
          rememberMe: false,
          hasPermission: createStoreHasPermission(),
        });
        getAuthChannel()?.postMessage({ type: 'clear' } satisfies AuthSyncMessage);
      },
      hasPermission: createStoreHasPermission(),
    }),
    {
      name: AUTH_STORAGE_KEY,
      storage: createJSONStorage(() => authStorage),
      // Keep hydration under DashboardLayout so persisted tokens are restored
      // exactly once before the protected route can redirect.
      skipHydration: true,
      // Always persist the real authenticated user (never the downgraded preview user).
      partialize: (state): PersistedAuthSlice => ({
        user: state.realUser ?? state.user,
        accessToken: state.accessToken,
        refreshToken: state.refreshToken,
        rememberMe: state.rememberMe,
      }),
      merge: (persistedState, currentState) => {
        const persisted = (persistedState as Partial<PersistedAuthSlice> | undefined) ?? {};
        const persistedRealUser = persisted.user ?? null;
        const restored = isRealAdminUser(persistedRealUser)
          ? readStoredRolePreviewState(persistedRealUser?.id)
          : { role: 'ADMIN' as const, branchId: null, branchName: null, account: undefined };
        return {
          ...currentState,
          accessToken: persisted.accessToken ?? null,
          refreshToken: persisted.refreshToken ?? null,
          rememberMe: Boolean(persisted.rememberMe),
          realUser: persistedRealUser,
          viewAsRole: restored.role,
          viewAsBranchId: restored.branchId,
          viewAsBranchName: restored.branchName,
          viewAsAccount: restored.account ?? null,
          user: buildEffectiveAuthUser(
            persistedRealUser,
            restored.role,
            restored.branchId,
            restored.account,
          ),
          hasPermission: createStoreHasPermission(),
        };
      },
    },
  ),
);

getAuthChannel()?.addEventListener('message', (event: MessageEvent<AuthSyncMessage>) => {
  if (event.data.type === 'tokens') {
    useAuthStore.setState({
      accessToken: event.data.accessToken,
      refreshToken: event.data.refreshToken,
    });
    return;
  }
  clearStoredRolePreview();
  useAuthStore.setState({
    realUser: null,
    user: null,
    viewAsRole: 'ADMIN',
    viewAsBranchId: null,
    viewAsBranchName: null,
    viewAsAccount: null,
    accessToken: null,
    refreshToken: null,
    rememberMe: false,
    hasPermission: createStoreHasPermission(),
  });
});
