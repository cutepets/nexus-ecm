'use client';

import { useMemo, useState } from 'react';
import {
  AlertTriangle,
  ArrowDown,
  ArrowUp,
  Award,
  Check,
  Eye,
  EyeOff,
  Loader2,
  Pencil,
  Plus,
  RefreshCw,
  ShieldAlert,
  Trash2,
  X,
} from 'lucide-react';
import { toast } from 'sonner';
import {
  PAYROLL_ADJUSTMENT_PERMISSIONS,
  REWARD_PENALTY_BONUS_TYPES,
  REWARD_PENALTY_PENALTY_TYPES,
  REWARD_PENALTY_TYPE_LABELS,
  type RewardPenaltyReason,
  type RewardPenaltyType,
} from '@nexus/shared';
import { ConfirmDeleteDialog } from '@/components/shared/confirm-delete-dialog';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Skeleton } from '@/components/ui/skeleton';
import { cn } from '@/lib/utils';
import { useAuthStore } from '@/stores/auth-store';
import {
  getRewardPenaltyErrorMessage,
  isConflictError,
  isForbiddenError,
  useCreateRewardPenaltyReason,
  useDeleteRewardPenaltyReason,
  useReorderRewardPenaltyReasons,
  useRewardPenaltyReasons,
  useUpdateRewardPenaltyReason,
} from './api';
import { REWARD_PENALTY_TYPE_TONES, getPayrollAdjustmentScope } from './helpers';

type ReasonGroupTab = 'bonus' | 'penalty';

const GROUP_TABS: ReadonlyArray<{
  id: ReasonGroupTab;
  label: string;
  types: readonly RewardPenaltyType[];
}> = [
  {
    id: 'bonus',
    label: 'Thưởng',
    types: REWARD_PENALTY_BONUS_TYPES,
  },
  {
    id: 'penalty',
    label: 'Phạt',
    types: REWARD_PENALTY_PENALTY_TYPES,
  },
];

export function RewardPenaltyReasonSettings({
  embedded = false,
}: {
  embedded?: boolean;
}) {
  const user = useAuthStore((state) => state.user);
  const readScope = getPayrollAdjustmentScope(
    user,
    PAYROLL_ADJUSTMENT_PERMISSIONS.READ,
  );
  const updateScope = getPayrollAdjustmentScope(
    user,
    PAYROLL_ADJUSTMENT_PERMISSIONS.UPDATE,
  );

  const canRead = readScope === 'ALL' || readScope === 'BRANCH';
  const canManage = updateScope === 'ALL';

  const reasonsQuery = useRewardPenaltyReasons(
    { includeInactive: true },
    canRead,
  );

  const createMutation = useCreateRewardPenaltyReason({ silent: true });
  const updateMutation = useUpdateRewardPenaltyReason({ silent: true });
  const reorderMutation = useReorderRewardPenaltyReasons({ silent: true });
  const deleteMutation = useDeleteRewardPenaltyReason({ silent: true });

  const [activeTab, setActiveTab] = useState<ReasonGroupTab>('bonus');
  const [newReasonByType, setNewReasonByType] = useState<
    Partial<Record<RewardPenaltyType, string>>
  >({});
  const [addErrorByType, setAddErrorByType] = useState<
    Partial<Record<RewardPenaltyType, string>>
  >({});
  const [addingType, setAddingType] = useState<RewardPenaltyType | null>(null);

  const [editingId, setEditingId] = useState<string | null>(null);
  const [editingLabel, setEditingLabel] = useState('');
  const [editError, setEditError] = useState<string | null>(null);

  const [togglingId, setTogglingId] = useState<string | null>(null);
  const [reorderingType, setReorderingType] =
    useState<RewardPenaltyType | null>(null);
  const [deletingReason, setDeletingReason] =
    useState<RewardPenaltyReason | null>(null);

  const itemsByType = useMemo(() => {
    const map = new Map<RewardPenaltyType, RewardPenaltyReason[]>();
    for (const group of GROUP_TABS) {
      for (const type of group.types) {
        map.set(type, []);
      }
    }
    const items = reasonsQuery.data?.items ?? [];
    for (const item of items) {
      const bucket = map.get(item.type);
      if (bucket) {
        bucket.push(item);
      }
    }
    for (const list of map.values()) {
      list.sort(
        (a, b) =>
          a.sortOrder - b.sortOrder || a.createdAt.localeCompare(b.createdAt),
      );
    }
    return map;
  }, [reasonsQuery.data?.items]);

  const groupStats = useMemo(() => {
    const stats: Record<ReasonGroupTab, { total: number; active: number }> = {
      bonus: { total: 0, active: 0 },
      penalty: { total: 0, active: 0 },
    };
    for (const group of GROUP_TABS) {
      let total = 0;
      let active = 0;
      for (const type of group.types) {
        const list = itemsByType.get(type) ?? [];
        total += list.length;
        active += list.filter((item) => item.isActive).length;
      }
      stats[group.id] = { total, active };
    }
    return stats;
  }, [itemsByType]);

  const currentTabConfig =
    GROUP_TABS.find((group) => group.id === activeTab) ?? GROUP_TABS[0];

  const handleAdd = async (type: RewardPenaltyType) => {
    if (!canManage || addingType !== null) return;
    const label = (newReasonByType[type] ?? '').trim();
    if (!label) {
      const msg = 'Vui lòng nhập nội dung lý do mẫu.';
      setAddErrorByType((prev) => ({ ...prev, [type]: msg }));
      toast.error(msg);
      return;
    }

    setAddErrorByType((prev) => ({ ...prev, [type]: undefined }));
    setAddingType(type);
    try {
      await createMutation.mutateAsync({ type, label });
      setNewReasonByType((prev) => ({ ...prev, [type]: '' }));
      toast.success(
        `Đã thêm lý do mẫu cho "${REWARD_PENALTY_TYPE_LABELS[type]}".`,
      );
    } catch (error) {
      const fallback = isConflictError(error)
        ? 'Lý do mẫu này đã tồn tại trong cùng loại phiếu.'
        : 'Không thể thêm lý do mẫu.';
      const msg = getRewardPenaltyErrorMessage(error, fallback);
      setAddErrorByType((prev) => ({ ...prev, [type]: msg }));
      toast.error(msg);
    } finally {
      setAddingType(null);
    }
  };

  const handleStartEdit = (item: RewardPenaltyReason) => {
    setEditingId(item.id);
    setEditingLabel(item.label);
    setEditError(null);
  };

  const handleCancelEdit = () => {
    setEditingId(null);
    setEditingLabel('');
    setEditError(null);
  };

  const handleSaveEdit = async (item: RewardPenaltyReason) => {
    if (!canManage || updateMutation.isPending) return;
    const clean = editingLabel.trim();
    if (!clean) {
      const msg = 'Tên lý do không được để trống.';
      setEditError(msg);
      toast.error(msg);
      return;
    }

    if (clean === item.label.trim()) {
      handleCancelEdit();
      return;
    }

    setEditError(null);
    try {
      await updateMutation.mutateAsync({
        id: item.id,
        payload: { label: clean },
        method: 'PATCH',
      });
      handleCancelEdit();
      toast.success('Đã cập nhật tên lý do mẫu.');
    } catch (error) {
      const fallback = isConflictError(error)
        ? 'Tên lý do đã tồn tại trong cùng loại phiếu.'
        : 'Không thể cập nhật lý do mẫu.';
      const msg = getRewardPenaltyErrorMessage(error, fallback);
      setEditError(msg);
      toast.error(msg);
    }
  };

  const handleToggleActive = async (item: RewardPenaltyReason) => {
    if (!canManage || togglingId !== null) return;
    setTogglingId(item.id);
    const nextActive = !item.isActive;
    try {
      await updateMutation.mutateAsync({
        id: item.id,
        payload: { isActive: nextActive },
        method: 'PATCH',
      });
      toast.success(
        nextActive
          ? 'Đã bật lại lý do mẫu trong biểu mẫu lập phiếu.'
          : 'Đã ẩn lý do mẫu khỏi biểu mẫu lập phiếu.',
      );
    } catch (error) {
      toast.error(
        getRewardPenaltyErrorMessage(
          error,
          'Không thể cập nhật trạng thái lý do mẫu.',
        ),
      );
    } finally {
      setTogglingId(null);
    }
  };

  const handleMove = async (
    type: RewardPenaltyType,
    index: number,
    direction: -1 | 1,
  ) => {
    if (!canManage || reorderingType !== null) return;
    const list = itemsByType.get(type) ?? [];
    const targetIndex = index + direction;
    if (
      index < 0 ||
      targetIndex < 0 ||
      targetIndex >= list.length ||
      index === targetIndex
    ) {
      return;
    }

    const nextList = [...list];
    const [moved] = nextList.splice(index, 1);
    nextList.splice(targetIndex, 0, moved);

    setReorderingType(type);
    try {
      await reorderMutation.mutateAsync({
        type,
        orderedIds: nextList.map((entry) => entry.id),
      });
    } catch (error) {
      toast.error(
        getRewardPenaltyErrorMessage(
          error,
          'Không thể sắp xếp lại thứ tự lý do mẫu.',
        ),
      );
    } finally {
      setReorderingType(null);
    }
  };

  const handleConfirmDelete = async () => {
    if (!canManage || !deletingReason || deleteMutation.isPending) return;
    try {
      const result = await deleteMutation.mutateAsync(deletingReason.id);
      setDeletingReason(null);
      if (editingId === deletingReason.id) {
        handleCancelEdit();
      }
      if (result.action === 'DEACTIVATED') {
        toast.info(
          result.message ||
            `Lý do đang được tham chiếu bởi ${result.usedCount} phiếu nên đã tự động chuyển sang trạng thái Đã ẩn.`,
        );
      } else {
        toast.success(result.message || 'Đã xóa lý do mẫu.');
      }
    } catch (error) {
      toast.error(
        getRewardPenaltyErrorMessage(error, 'Không thể xóa lý do mẫu.'),
      );
    }
  };

  if (!canRead) {
    return (
      <section className="rounded-card border border-border bg-card p-4 shadow-card sm:p-6">
        <div className="flex items-start gap-3 rounded-xl border border-amber-200 bg-amber-50/80 p-4 text-sm text-amber-900">
          <ShieldAlert className="mt-0.5 size-5 shrink-0" aria-hidden="true" />
          <span>Bạn không có quyền xem danh mục lý do thưởng phạt.</span>
        </div>
      </section>
    );
  }

  return (
    <section className="space-y-5 rounded-card border border-border bg-card p-4 shadow-card sm:p-6">
      {!embedded ? (
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div className="flex items-start gap-3">
            <span className="rounded-xl bg-accent-purple/15 p-2 text-purple-700">
              <Award className="size-5" aria-hidden="true" />
            </span>
            <div>
              <h2 className="font-semibold text-ink">
                Danh mục lý do thưởng phạt
              </h2>
              <p className="mt-1 text-sm text-ink-muted">
                Quản lý các lý do mẫu dùng sẵn khi lập phiếu thưởng phạt theo từng
                loại phiếu. Lý do đã có phiếu sử dụng sẽ tự động chuyển sang trạng
                thái ẩn thay vì xóa cứng để bảo toàn lịch sử.
              </p>
            </div>
          </div>
        </div>
      ) : null}

      {!canManage && !embedded ? (
        <div className="flex items-start gap-2.5 rounded-xl border border-border bg-canvas/60 px-3.5 py-2.5 text-xs text-ink-muted">
          <ShieldAlert className="mt-0.5 size-4 shrink-0" aria-hidden="true" />
          <span>
            Bạn đang xem ở chế độ chỉ đọc. Chỉ quản trị viên hoặc nhân sự phạm
            vi toàn công ty mới có quyền thêm, sửa, sắp xếp hoặc xóa lý do mẫu.
          </span>
        </div>
      ) : null}

      {/* Nhóm tab Thưởng / Phạt */}
      <div
        role="tablist"
        aria-label="Nhóm lý do thưởng phạt"
        className="flex flex-wrap gap-2 border-b border-border pb-3"
      >
        {GROUP_TABS.map((group) => {
          const selected = activeTab === group.id;
          const stat = groupStats[group.id];
          return (
            <button
              key={group.id}
              type="button"
              role="tab"
              aria-selected={selected}
              onClick={() => {
                setActiveTab(group.id);
                handleCancelEdit();
              }}
              className={cn(
                'inline-flex items-center gap-2 rounded-lg px-3.5 py-2 text-sm font-medium transition-colors',
                selected
                  ? 'bg-ink text-white'
                  : 'bg-canvas text-ink-muted hover:text-ink',
              )}
            >
              <span>{group.label}</span>
              <span
                className={cn(
                  'rounded-full px-2 py-0.5 text-xs tabular-nums',
                  selected
                    ? 'bg-white/20 text-white'
                    : 'bg-card text-ink-subtle',
                )}
              >
                {stat.active}/{stat.total}
              </span>
            </button>
          );
        })}
      </div>

      {reasonsQuery.isLoading ? (
        <div className="space-y-4">
          <Skeleton className="h-36 w-full rounded-2xl" />
          <Skeleton className="h-36 w-full rounded-2xl" />
        </div>
      ) : reasonsQuery.isError ? (
        <div
          role="alert"
          className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-red-200 bg-red-50/80 p-4 text-sm text-red-800"
        >
          <div className="flex items-start gap-2.5">
            <AlertTriangle className="mt-0.5 size-4 shrink-0" />
            <span>
              {isForbiddenError(reasonsQuery.error)
                ? 'Bạn không có quyền xem danh mục lý do thưởng phạt.'
                : getRewardPenaltyErrorMessage(
                    reasonsQuery.error,
                    'Không tải được danh mục lý do thưởng phạt.',
                  )}
            </span>
          </div>
          <Button
            type="button"
            variant="secondary"
            size="sm"
            onClick={() => void reasonsQuery.refetch()}
          >
            <RefreshCw className="size-3.5" /> Thử lại
          </Button>
        </div>
      ) : (
        <div className="space-y-4">
          {currentTabConfig.types.map((type) => {
            const items = itemsByType.get(type) ?? [];
            const activeCount = items.filter((item) => item.isActive).length;
            const draftNew = newReasonByType[type] ?? '';
            const addError = addErrorByType[type];
            const isAddingThisType = addingType === type;
            const isReorderingThisType = reorderingType === type;

            return (
              <div
                key={type}
                className="rounded-2xl border border-border bg-canvas/35 p-4"
              >
                <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
                  <div className="flex flex-wrap items-center gap-2">
                    <Badge tone={REWARD_PENALTY_TYPE_TONES[type]}>
                      {REWARD_PENALTY_TYPE_LABELS[type]}
                    </Badge>
                    <span className="font-mono text-xs text-ink-subtle">
                      {type}
                    </span>
                  </div>
                  <span className="text-xs text-ink-muted">
                    Đang hoạt động {activeCount}/{items.length} lý do
                  </span>
                </div>

                <div className="space-y-2">
                  {items.length > 0 ? (
                    items.map((item, index) => {
                      const isEditing = editingId === item.id;
                      const isToggling = togglingId === item.id;
                      const isRowBusy =
                        isToggling ||
                        isReorderingThisType ||
                        (deleteMutation.isPending &&
                          deletingReason?.id === item.id);

                      return (
                        <div
                          key={item.id}
                          className={cn(
                            'flex flex-wrap items-center justify-between gap-2 rounded-xl border border-border bg-card px-3 py-2.5 text-sm transition-colors',
                            !item.isActive && 'bg-canvas/70 opacity-80',
                          )}
                        >
                          {isEditing && canManage ? (
                            <form
                              onSubmit={(event) => {
                                event.preventDefault();
                                void handleSaveEdit(item);
                              }}
                              className="flex min-w-0 flex-1 flex-col gap-2"
                            >
                              <div className="flex flex-wrap items-center gap-2">
                                <Input
                                  aria-label="Sửa tên lý do mẫu"
                                  value={editingLabel}
                                  onChange={(event) => {
                                    setEditingLabel(event.target.value);
                                    if (editError) setEditError(null);
                                  }}
                                  maxLength={200}
                                  className="h-9 min-w-52 flex-1"
                                  autoFocus
                                  disabled={updateMutation.isPending}
                                />
                                <Button
                                  type="submit"
                                  size="sm"
                                  variant="primary"
                                  disabled={updateMutation.isPending}
                                >
                                  {updateMutation.isPending ? (
                                    <Loader2 className="size-3.5 animate-spin" />
                                  ) : (
                                    <Check className="size-3.5" />
                                  )}
                                  Lưu
                                </Button>
                                <Button
                                  type="button"
                                  size="sm"
                                  variant="secondary"
                                  disabled={updateMutation.isPending}
                                  onClick={handleCancelEdit}
                                >
                                  <X className="size-3.5" />
                                  Hủy
                                </Button>
                              </div>
                              {editError ? (
                                <p className="text-xs text-red-600">
                                  {editError}
                                </p>
                              ) : null}
                            </form>
                          ) : (
                            <>
                              <div className="flex min-w-0 flex-1 flex-wrap items-center gap-2">
                                <span className="w-5 shrink-0 text-right text-xs tabular-nums text-ink-subtle">
                                  {index + 1}.
                                </span>
                                <span
                                  className={cn(
                                    'min-w-0 break-words font-medium text-ink',
                                    !item.isActive &&
                                      'line-through text-ink-muted',
                                  )}
                                >
                                  {item.label}
                                </span>
                                {item.isActive ? (
                                  <Badge tone="mint" className="shrink-0">
                                    Hoạt động
                                  </Badge>
                                ) : (
                                  <Badge tone="neutral" className="shrink-0">
                                    Đã ẩn
                                  </Badge>
                                )}
                                <Badge
                                  tone="neutral"
                                  className="shrink-0 tabular-nums"
                                  title={`Đã dùng trong ${item.usedCount} phiếu thưởng phạt`}
                                >
                                  {item.usedCount} phiếu
                                </Badge>
                              </div>

                              {canManage ? (
                                <div className="flex shrink-0 flex-wrap items-center gap-1">
                                  <Button
                                    type="button"
                                    size="icon"
                                    variant="ghost"
                                    className="size-8"
                                    disabled={index === 0 || isRowBusy}
                                    aria-label={`Đưa "${item.label}" lên`}
                                    title="Đưa lên"
                                    onClick={() =>
                                      void handleMove(type, index, -1)
                                    }
                                  >
                                    <ArrowUp className="size-3.5" />
                                  </Button>
                                  <Button
                                    type="button"
                                    size="icon"
                                    variant="ghost"
                                    className="size-8"
                                    disabled={
                                      index === items.length - 1 || isRowBusy
                                    }
                                    aria-label={`Đưa "${item.label}" xuống`}
                                    title="Đưa xuống"
                                    onClick={() =>
                                      void handleMove(type, index, 1)
                                    }
                                  >
                                    <ArrowDown className="size-3.5" />
                                  </Button>
                                  <Button
                                    type="button"
                                    size="sm"
                                    variant="ghost"
                                    className="h-8 px-2"
                                    disabled={isRowBusy}
                                    onClick={() => handleStartEdit(item)}
                                  >
                                    <Pencil className="size-3.5" />
                                    Sửa
                                  </Button>
                                  <Button
                                    type="button"
                                    size="sm"
                                    variant="ghost"
                                    className="h-8 px-2"
                                    disabled={isRowBusy}
                                    onClick={() =>
                                      void handleToggleActive(item)
                                    }
                                  >
                                    {isToggling ? (
                                      <Loader2 className="size-3.5 animate-spin" />
                                    ) : item.isActive ? (
                                      <EyeOff className="size-3.5" />
                                    ) : (
                                      <Eye className="size-3.5" />
                                    )}
                                    {item.isActive ? 'Ẩn' : 'Hiện'}
                                  </Button>
                                  <Button
                                    type="button"
                                    size="sm"
                                    variant="ghost"
                                    className="h-8 px-2 text-rose-600 hover:bg-rose-50 hover:text-rose-700"
                                    disabled={isRowBusy}
                                    onClick={() => setDeletingReason(item)}
                                  >
                                    <Trash2 className="size-3.5" />
                                    Xóa
                                  </Button>
                                </div>
                              ) : null}
                            </>
                          )}
                        </div>
                      );
                    })
                  ) : (
                    <p className="rounded-xl border border-dashed border-border bg-card px-3 py-3 text-center text-xs text-ink-subtle">
                      Chưa có lý do mẫu nào cho loại này.
                    </p>
                  )}
                </div>

                {canManage ? (
                  <form
                    onSubmit={(event) => {
                      event.preventDefault();
                      void handleAdd(type);
                    }}
                    className="mt-3 space-y-1.5"
                  >
                    <div className="flex flex-wrap items-center gap-2">
                      <Input
                        value={draftNew}
                        onChange={(event) => {
                          setNewReasonByType((prev) => ({
                            ...prev,
                            [type]: event.target.value,
                          }));
                          if (addError) {
                            setAddErrorByType((prev) => ({
                              ...prev,
                              [type]: undefined,
                            }));
                          }
                        }}
                        placeholder={`Nhập lý do mẫu cho ${REWARD_PENALTY_TYPE_LABELS[type]}…`}
                        aria-label={`Thêm lý do mẫu cho ${REWARD_PENALTY_TYPE_LABELS[type]}`}
                        maxLength={200}
                        disabled={isAddingThisType}
                        className="h-9 min-w-52 flex-1 bg-card"
                      />
                      <Button
                        type="submit"
                        size="sm"
                        variant="secondary"
                        disabled={isAddingThisType}
                      >
                        {isAddingThisType ? (
                          <Loader2 className="size-4 animate-spin" />
                        ) : (
                          <Plus className="size-4" />
                        )}
                        Thêm
                      </Button>
                    </div>
                    {addError ? (
                      <p className="text-xs text-red-600">{addError}</p>
                    ) : null}
                  </form>
                ) : null}
              </div>
            );
          })}
        </div>
      )}

      <ConfirmDeleteDialog
        open={Boolean(deletingReason)}
        title={
          deletingReason && deletingReason.usedCount > 0
            ? 'Xác nhận xóa / ẩn lý do'
            : 'Xác nhận xóa lý do'
        }
        description={
          deletingReason
            ? deletingReason.usedCount > 0
              ? `Lý do "${deletingReason.label}" đang được dùng trong ${deletingReason.usedCount} phiếu thưởng phạt. Khi xóa, hệ thống sẽ tự chuyển sang trạng thái Đã ẩn để giữ nguyên lịch sử phiếu.`
              : `Xóa vĩnh viễn lý do "${deletingReason.label}" khỏi danh mục?`
            : ''
        }
        pending={deleteMutation.isPending}
        onOpenChange={(open) => {
          if (!open && !deleteMutation.isPending) {
            setDeletingReason(null);
          }
        }}
        onConfirm={() => void handleConfirmDelete()}
      />
    </section>
  );
}
