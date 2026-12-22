'use client';

import { useContext, useEffect, useMemo } from 'react';
import { QueryClientContext, type QueryClient } from '@tanstack/react-query';
import { Eye } from 'lucide-react';
import { Select } from '@/components/ui/select';
import { useRolePreviewBranches } from '@/features/settings/api';
import {
  useRolePreviewAccounts,
  useRolePreviewOwner,
} from '@/features/users/role-preview-accounts';
import { cn } from '@/lib/utils';
import { useAuthStore } from '@/stores/auth-store';
import { isRealAdminUser, ROLE_PREVIEW_OPTIONS, type RolePreviewMode } from '@/stores/role-preview';

export function invalidatePreviewScopedQueries(queryClient: QueryClient | undefined): void {
  if (!queryClient) return;
  void queryClient.invalidateQueries({
    predicate: (query) => {
      const root = query.queryKey[0];
      if (root === 'auth' || root === 'system' || root === 'role-preview') {
        return false;
      }
      if (root === 'settings' && query.queryKey[1] === 'branding') {
        return false;
      }
      return true;
    },
  });
}

export interface RolePreviewSwitcherProps {
  onSelectRole?: (role: RolePreviewMode) => void;
  onSelectBranch?: (branchId: string) => void;
  className?: string;
}

export function RolePreviewSwitcher({
  onSelectRole,
  onSelectBranch,
  className,
}: RolePreviewSwitcherProps) {
  const queryClient = useContext(QueryClientContext);
  const realUser = useAuthStore((state) => state.realUser ?? state.user);
  const viewAsRole = useAuthStore((state) => state.viewAsRole);
  const viewAsBranchId = useAuthStore((state) => state.viewAsBranchId);
  const viewAsBranchName = useAuthStore((state) => state.viewAsBranchName);
  const setViewAsRole = useAuthStore((state) => state.setViewAsRole);
  const setViewAsBranch = useAuthStore((state) => state.setViewAsBranch);

  const viewAsAccount = useAuthStore((state) => state.viewAsAccount);
  const setViewAsAccount = useAuthStore((state) => state.setViewAsAccount);

  const canPreview = isRealAdminUser(realUser);
  const { data: profile } = useRolePreviewOwner(canPreview);
  const { data: accounts } = useRolePreviewAccounts(canPreview);
  const { data: branches, isLoading: isLoadingBranches } = useRolePreviewBranches(canPreview);

  const availableBranches = useMemo(() => {
    const list = branches ?? [];
    const activeOnly = list.filter((branch) => branch.isActive !== false);
    return activeOnly.length > 0 ? activeOnly : list;
  }, [branches]);

  // Keep the viewed person's grants current; leave the preview if the account is gone.
  useEffect(() => {
    if (!canPreview || !viewAsAccount || !accounts) return;
    const latest = accounts.find((account) => account.id === viewAsAccount.id);
    if (latest && JSON.stringify(latest) === JSON.stringify(viewAsAccount)) return;
    if (latest) setViewAsAccount(latest);
    else setViewAsRole('ADMIN');
    invalidatePreviewScopedQueries(queryClient);
  }, [accounts, canPreview, queryClient, setViewAsAccount, setViewAsRole, viewAsAccount]);

  useEffect(() => {
    if (viewAsAccount) return;
    if (!canPreview || viewAsRole === 'ADMIN' || availableBranches.length === 0) return;

    if (viewAsRole === 'MANAGER') {
      if (!viewAsBranchId) return;
      const matched = availableBranches.find((branch) => branch.id === viewAsBranchId);
      if (!matched) {
        setViewAsBranch(null);
        invalidatePreviewScopedQueries(queryClient);
        return;
      }
      if (matched.name && matched.name !== viewAsBranchName) {
        setViewAsBranch({ id: matched.id, name: matched.name });
      }
      return;
    }

    const matched = viewAsBranchId
      ? availableBranches.find((branch) => branch.id === viewAsBranchId)
      : undefined;

    if (!matched) {
      const firstBranch = availableBranches[0];
      setViewAsBranch({ id: firstBranch.id, name: firstBranch.name });
      invalidatePreviewScopedQueries(queryClient);
      return;
    }

    if (matched.name && matched.name !== viewAsBranchName) {
      setViewAsBranch({ id: matched.id, name: matched.name });
    }
  }, [
    availableBranches,
    canPreview,
    queryClient,
    setViewAsBranch,
    viewAsAccount,
    viewAsBranchId,
    viewAsBranchName,
    viewAsRole,
  ]);

  if (!canPreview) return null;

  const isBranchPreviewActive =
    !viewAsAccount && (viewAsRole === 'MANAGER' || viewAsRole === 'STAFF');
  const accountOptions = accounts ?? (viewAsAccount ? [viewAsAccount] : []);
  const effectiveSelectedBranchId =
    viewAsRole !== 'STAFF'
      ? viewAsBranchId && availableBranches.some((b) => b.id === viewAsBranchId)
        ? viewAsBranchId
        : ''
      : viewAsBranchId && availableBranches.some((b) => b.id === viewAsBranchId)
        ? viewAsBranchId
        : (availableBranches[0]?.id ?? '');

  const defaultAccountLabel = `${realUser?.fullName} (${
    profile?.username ? `Mặc định · @${profile.username}` : 'Mặc định'
  })`;

  const handleSelectRole = (role: RolePreviewMode) => {
    if (role === 'ADMIN') {
      setViewAsRole('ADMIN');
      invalidatePreviewScopedQueries(queryClient);
      onSelectRole?.(role);
      return;
    }

    if (role === 'MANAGER') {
      setViewAsRole('MANAGER', null);
      invalidatePreviewScopedQueries(queryClient);
      onSelectRole?.(role);
      return;
    }

    const currentMatch = viewAsBranchId
      ? availableBranches.find((branch) => branch.id === viewAsBranchId)
      : undefined;
    const targetBranch = currentMatch ?? availableBranches[0] ?? null;

    setViewAsRole(
      role,
      targetBranch
        ? { id: targetBranch.id, name: targetBranch.name }
        : viewAsBranchId
          ? { id: viewAsBranchId, name: viewAsBranchName }
          : null,
    );
    invalidatePreviewScopedQueries(queryClient);
    onSelectRole?.(role);
  };

  const handleSelectAccount = (value: string) => {
    const account = accountOptions.find((item) => item.id === value);
    if (!account) {
      handleSelectRole(value as RolePreviewMode);
      return;
    }
    setViewAsAccount(account);
    invalidatePreviewScopedQueries(queryClient);
  };

  const handleSelectBranch = (nextBranchId: string) => {
    if (!nextBranchId && viewAsRole === 'MANAGER') {
      setViewAsBranch(null);
      invalidatePreviewScopedQueries(queryClient);
      onSelectBranch?.('');
      return;
    }
    const matched = availableBranches.find((branch) => branch.id === nextBranchId);
    if (!matched) return;
    setViewAsBranch({ id: matched.id, name: matched.name });
    invalidatePreviewScopedQueries(queryClient);
    onSelectBranch?.(matched.id);
  };

  return (
    <div
      data-role-preview-switcher
      data-active-role={viewAsRole}
      data-active-branch-id={viewAsBranchId ?? undefined}
      className={cn('px-2 py-1.5', className)}
    >
      <div className="mb-2 flex items-center gap-2 text-sm font-semibold text-ink">
        <span className="grid size-8 shrink-0 place-items-center rounded-lg bg-purple-500/10 text-purple-700">
          <Eye className="size-4" aria-hidden="true" />
        </span>
        <span>Xem quyền</span>
      </div>
      <div className="space-y-2">
        <div className="space-y-1">
          <label
            htmlFor="role-preview-account-select"
            className="block text-[13px] font-medium text-ink-muted"
          >
            Tài khoản
          </label>
          <Select
            id="role-preview-account-select"
            data-role-preview-account-select
            value={viewAsAccount?.id ?? viewAsRole}
            onKeyDown={(event) => event.stopPropagation()}
            onChange={(event) => handleSelectAccount(event.target.value)}
            className="h-11 md:h-9 md:text-[13px]"
          >
            {ROLE_PREVIEW_OPTIONS.map((option) => (
              <option key={option.value} value={option.value}>
                {option.value === 'ADMIN' ? defaultAccountLabel : `Vai trò: ${option.label}`}
              </option>
            ))}
            {accountOptions.map((account) => (
              <option key={account.id} value={account.id}>
                {`${account.fullName} (${[...account.roleNames, `@${account.username}`].join(' · ')})`}
              </option>
            ))}
          </Select>
        </div>

        <div data-role-preview-branch-picker className="space-y-1">
          <label
            htmlFor="role-preview-branch-select"
            className="block text-[13px] font-medium text-ink-muted"
          >
            Chi nhánh
          </label>
          <Select
            id="role-preview-branch-select"
            data-role-preview-branch-select
            value={effectiveSelectedBranchId}
            disabled={!isBranchPreviewActive || isLoadingBranches || availableBranches.length === 0}
            onKeyDown={(event) => event.stopPropagation()}
            onChange={(event) => handleSelectBranch(event.target.value)}
            className="h-11 md:h-9 md:text-[13px]"
          >
            {viewAsAccount ? (
              <option value="">
                {viewAsAccount.branches.map((branch) => branch.name).join(', ') ||
                  'Chưa có chi nhánh'}
              </option>
            ) : isBranchPreviewActive && availableBranches.length === 0 ? (
              <option value="">{isLoadingBranches ? 'Đang tải…' : 'Chưa có chi nhánh'}</option>
            ) : (
              <>
                {viewAsRole !== 'STAFF' ? <option value="">Tất cả chi nhánh</option> : null}
                {availableBranches.map((branch) => (
                  <option key={branch.id} value={branch.id}>
                    {branch.name}
                  </option>
                ))}
              </>
            )}
          </Select>
        </div>
      </div>
    </div>
  );
}
