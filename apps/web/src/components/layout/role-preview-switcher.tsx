'use client';

import { useContext, useEffect, useMemo } from 'react';
import { QueryClientContext, type QueryClient } from '@tanstack/react-query';
import { Building2, Eye } from 'lucide-react';
import { Select } from '@/components/ui/select';
import { useRolePreviewBranches } from '@/features/settings/api';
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

  const canPreview = isRealAdminUser(realUser);
  const { data: branches, isLoading: isLoadingBranches } = useRolePreviewBranches(canPreview);

  const availableBranches = useMemo(() => {
    const list = branches ?? [];
    const activeOnly = list.filter((branch) => branch.isActive !== false);
    return activeOnly.length > 0 ? activeOnly : list;
  }, [branches]);

  useEffect(() => {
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
    viewAsBranchId,
    viewAsBranchName,
    viewAsRole,
  ]);

  if (!canPreview) return null;

  const isBranchPreviewActive = viewAsRole === 'MANAGER' || viewAsRole === 'STAFF';
  const effectiveSelectedBranchId =
    viewAsRole === 'MANAGER'
      ? viewAsBranchId && availableBranches.some((b) => b.id === viewAsBranchId)
        ? viewAsBranchId
        : ''
      : viewAsBranchId && availableBranches.some((b) => b.id === viewAsBranchId)
        ? viewAsBranchId
        : (availableBranches[0]?.id ?? '');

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
      <div className="mb-1.5 flex items-center gap-1.5 text-xs font-medium text-ink-muted">
        <Eye className="size-3.5 shrink-0 text-purple-700" aria-hidden="true" />
        <span>Xem quyền</span>
      </div>
      <fieldset aria-label="Xem quyền" className="grid grid-cols-3 gap-1 rounded-xl bg-canvas p-1">
        {ROLE_PREVIEW_OPTIONS.map((option) => {
          const active = viewAsRole === option.value;
          return (
            <button
              key={option.value}
              type="button"
              aria-pressed={active}
              data-role-preview-option={option.value}
              onClick={() => handleSelectRole(option.value)}
              className={cn(
                'min-h-9 rounded-lg px-1.5 text-[13px] font-medium whitespace-nowrap transition-colors duration-150 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-purple-500/40',
                active
                  ? 'bg-purple-700 text-white shadow-xs'
                  : 'text-ink-muted hover:bg-card hover:text-ink',
              )}
            >
              {option.label}
            </button>
          );
        })}
      </fieldset>

      {isBranchPreviewActive ? (
        <div data-role-preview-branch-picker className="mt-2 space-y-1">
          <label
            htmlFor="role-preview-branch-select"
            className="flex items-center gap-1.5 text-xs font-medium text-ink-muted"
          >
            <Building2 className="size-3.5 shrink-0 text-ink-subtle" aria-hidden="true" />
            <span>Chi nhánh</span>
          </label>
          <Select
            id="role-preview-branch-select"
            aria-label="Chi nhánh xem quyền"
            data-role-preview-branch-select
            value={effectiveSelectedBranchId}
            disabled={isLoadingBranches || availableBranches.length === 0}
            onKeyDown={(event) => event.stopPropagation()}
            onChange={(event) => handleSelectBranch(event.target.value)}
            className="h-9 text-[13px]"
          >
            {availableBranches.length === 0 ? (
              <option value="">{isLoadingBranches ? 'Đang tải…' : 'Chưa có chi nhánh'}</option>
            ) : (
              <>
                {viewAsRole === 'MANAGER' ? <option value="">Tất cả chi nhánh</option> : null}
                {availableBranches.map((branch) => (
                  <option key={branch.id} value={branch.id}>
                    {branch.name}
                  </option>
                ))}
              </>
            )}
          </Select>
        </div>
      ) : null}
    </div>
  );
}
