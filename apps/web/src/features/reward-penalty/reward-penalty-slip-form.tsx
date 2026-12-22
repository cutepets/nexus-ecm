'use client';

import { useEffect, useMemo, useRef, useState } from 'react';
import Image from 'next/image';
import { useRouter } from 'next/navigation';
import {
  AlertTriangle,
  Eye,
  ImagePlus,
  Loader2,
  Save,
  Send,
  Trash2,
  UserPlus,
  X,
} from 'lucide-react';
import { toast } from 'sonner';
import {
  PAYROLL_ADJUSTMENT_PERMISSIONS,
  REWARD_PENALTY_HANDLINGS,
  REWARD_PENALTY_TYPES,
  REWARD_PENALTY_TYPE_LABELS,
  REWARD_PENALTY_UPLOAD_LIMITS,
  getRewardPenaltyHandlingLabel,
  type CreateRewardPenaltySlipInput,
  type EmployeeListItem,
  type RewardPenaltyAllowedMimeType,
  type RewardPenaltyAttachmentInput,
  type RewardPenaltyHandling,
  type RewardPenaltyLineInput,
  type RewardPenaltyReasonTemplateRef,
  type RewardPenaltySlipDetailFull,
  type RewardPenaltySlipDetailResponse,
  type RewardPenaltyType,
  type RewardPenaltyWarning,
  type UpdateRewardPenaltySlipInput,
} from '@nexus/shared';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Dialog, DialogContent, DialogDescription, DialogTitle } from '@/components/ui/dialog';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { MoneyInput } from '@/components/ui/money-input';
import { Select } from '@/components/ui/select';
import { Textarea } from '@/components/ui/textarea';
import { TimeInput } from '@/components/ui/time-input';
import { useAuthStore } from '@/stores/auth-store';
import { useEmployeeBranches } from '@/features/employees/api';
import { useEmployeeSearch } from '@/features/employees/use-employee-search';
import {
  getRewardPenaltyErrorMessage,
  uploadRewardPenaltyAttachmentFile,
  useCreateRewardPenaltySlip,
  useRewardPenaltyReasons,
  useSubmitRewardPenaltySlip,
  useUpdateRewardPenaltySlip,
  validateRewardPenaltyImageFile,
} from './api';
import {
  buildVnIsoDateTime,
  formatFileSize,
  formatRewardPenaltyVnd,
  getPayrollAdjustmentScope,
  vnCurrentPayrollMonth,
  vnDateInputFromIso,
  vnTimeInputFromIso,
} from './helpers';
import { toggleEmployeePicks } from './employee-picks';
import { MonthSelectPicker } from './month-select-picker';
import {
  describeGroupAmounts,
  groupAmounts,
  pickNewEmployeeIds,
  type GroupAmountMode,
} from './group-amounts';

interface DraftLine {
  localKey: string;
  existingId?: string;
  originalEmployeeId?: string;
  employeeId: string;
  employeeNo: string;
  fullName: string;
  workStatus: string;
  amount: string;
  type: RewardPenaltyType | '';
  handling: RewardPenaltyHandling | '';
  note: string;
}

interface DraftAttachment {
  localKey: string;
  storageKey?: string;
  fileName: string;
  mimeType: RewardPenaltyAllowedMimeType;
  sizeBytes: number;
  previewUrl: string;
  isObjectUrl: boolean;
  uploading: boolean;
  error?: string;
}

export interface RewardPenaltySlipFormProps {
  mode: 'create' | 'edit';
  initialSlip?: RewardPenaltySlipDetailFull;
  inDialog?: boolean;
  onDirtyChange?: (dirty: boolean) => void;
  onCancel?: () => void;
  onSuccess?: (slip: RewardPenaltySlipDetailResponse, action: 'draft' | 'submit') => void;
}

function isInactiveStatus(status: string): boolean {
  return status === 'INACTIVE' || status === 'ABANDONED';
}

function employeeBelongsToBranch(employee: EmployeeListItem, branchId: string): boolean {
  if (!branchId) return true;
  if (employee.primaryBranch?.id === branchId) return true;
  return Boolean(employee.branchAssignments?.some((item) => item.branch.id === branchId));
}

function createLocalKey(prefix: string): string {
  return `${prefix}-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
}

function toInitialLines(slip?: RewardPenaltySlipDetailFull): DraftLine[] {
  if (!slip) return [];
  return slip.lines.map((line) => ({
    localKey: line.id,
    existingId: line.id,
    originalEmployeeId: line.employeeId,
    employeeId: line.employeeId,
    employeeNo: line.employee.employeeNo,
    fullName: line.employee.fullName,
    workStatus: line.employee.workStatus,
    amount: String(Math.round(Number(line.amount) || 0)),
    type: line.type ?? '',
    handling: line.handling ?? '',
    note: line.note ?? '',
  }));
}

function toInitialAttachments(slip?: RewardPenaltySlipDetailFull): DraftAttachment[] {
  if (!slip) return [];
  return slip.attachments.map((att) => ({
    localKey: att.id,
    storageKey: att.storageKey,
    fileName: att.fileName,
    mimeType: (REWARD_PENALTY_UPLOAD_LIMITS.ALLOWED_MIME_TYPES.includes(
      att.mimeType as RewardPenaltyAllowedMimeType,
    )
      ? att.mimeType
      : 'image/jpeg') as RewardPenaltyAllowedMimeType,
    sizeBytes: att.sizeBytes,
    previewUrl: att.downloadUrl,
    isObjectUrl: false,
    uploading: false,
  }));
}

export function RewardPenaltySlipForm({
  mode,
  initialSlip,
  inDialog = false,
  onDirtyChange,
  onCancel,
  onSuccess,
}: RewardPenaltySlipFormProps) {
  const router = useRouter();
  const user = useAuthStore((state) => state.user);
  const readScope = getPayrollAdjustmentScope(user, PAYROLL_ADJUSTMENT_PERMISSIONS.READ);
  const canReadReasons = readScope === 'ALL' || readScope === 'BRANCH';
  const createScope = getPayrollAdjustmentScope(
    user,
    mode === 'edit' ? PAYROLL_ADJUSTMENT_PERMISSIONS.UPDATE : PAYROLL_ADJUSTMENT_PERMISSIONS.CREATE,
  );
  const isBranchScoped = createScope === 'BRANCH';

  const initialType: RewardPenaltyType = initialSlip?.type ?? 'WORK_PENALTY';
  const initialReasonId: string | null = initialSlip?.reasonId ?? null;
  const initialReason: string = initialSlip?.reason ?? '';

  const [savedDraftId, setSavedDraftId] = useState<string | null>(initialSlip?.id ?? null);
  // Phiếu đã gửi kiểm tra hoặc đã duyệt: chỉ lưu thay đổi, không gửi lại.
  const isPendingEdit = Boolean(initialSlip && initialSlip.status !== 'DRAFT');
  const [branchId, setBranchId] = useState(initialSlip?.branch.id ?? '');
  const [occurredDate, setOccurredDate] = useState(() =>
    vnDateInputFromIso(initialSlip?.occurredAt),
  );
  const [occurredTime, setOccurredTime] = useState(() =>
    vnTimeInputFromIso(initialSlip?.occurredAt),
  );
  const [payrollMonth, setPayrollMonth] = useState(
    initialSlip?.payrollMonth ?? vnCurrentPayrollMonth(),
  );
  const [type, setType] = useState<RewardPenaltyType>(initialType);
  const [handling, setHandling] = useState<RewardPenaltyHandling>(
    initialSlip?.handling ?? 'PAYROLL_ADJUSTMENT',
  );
  const [orderCode, setOrderCode] = useState(initialSlip?.orderCode ?? '');
  const [selectedReasonId, setSelectedReasonId] = useState<string | null>(initialReasonId);
  const [reason, setReason] = useState<string>(initialReason);
  const [lines, setLines] = useState<DraftLine[]>(() => toInitialLines(initialSlip));
  const [attachments, setAttachments] = useState<DraftAttachment[]>(() =>
    toInitialAttachments(initialSlip),
  );

  const [employeeSearch, setEmployeeSearch] = useState('');
  const [pickedEmployeeIds, setPickedEmployeeIds] = useState<string[]>([]);
  const [pickerOpen, setPickerOpen] = useState(false);
  // Mặc định chỉ lọc NV theo chi nhánh của phiếu; nút All bật tìm toàn bộ.
  const [filterByBranch, setFilterByBranch] = useState(true);
  const [groupAmount, setGroupAmount] = useState('');
  const [groupMode, setGroupMode] = useState<GroupAmountMode>('split');
  // localKey các dòng thuộc nhóm áp tiền, theo thứ tự chọn (quyết định ai nhận dư 1đ).
  const [groupKeys, setGroupKeys] = useState<string[]>([]);
  const [previewAttachment, setPreviewAttachment] = useState<DraftAttachment | null>(null);
  const [serverWarnings, setServerWarnings] = useState<RewardPenaltyWarning[]>(
    initialSlip?.warnings ?? [],
  );
  const [formError, setFormError] = useState<string | null>(null);
  const [submittingAction, setSubmittingAction] = useState<'draft' | 'submit' | null>(null);

  const submitLockRef = useRef(false);
  const fileInputRef = useRef<HTMLInputElement>(null);
  const pickerRef = useRef<HTMLDivElement>(null);
  const objectUrlsRef = useRef<Set<string>>(new Set());
  const baselineBranchIdRef = useRef<string>(initialSlip?.branch.id ?? '');
  const initialOccurredDateRef = useRef(occurredDate);
  const initialOccurredTimeRef = useRef(occurredTime);
  const initialPayrollMonthRef = useRef(payrollMonth);
  const initialLinesSerializedRef = useRef(
    JSON.stringify(
      toInitialLines(initialSlip).map((line) => ({
        employeeId: line.employeeId,
        amount: line.amount,
        type: line.type,
        handling: line.handling,
        note: line.note,
      })),
    ),
  );
  const initialAttachmentsSerializedRef = useRef(
    JSON.stringify(toInitialAttachments(initialSlip).map((att) => att.storageKey ?? att.fileName)),
  );

  const branchesQuery = useEmployeeBranches();
  const branches = useMemo(() => branchesQuery.data ?? [], [branchesQuery.data]);

  useEffect(() => {
    if (!branchId && branches.length > 0) {
      const defaultId = branches[0].id;
      if (!baselineBranchIdRef.current) {
        baselineBranchIdRef.current = defaultId;
      }
      setBranchId(defaultId);
    }
  }, [branchId, branches]);

  const reasonsQuery = useRewardPenaltyReasons({ type, includeInactive: false }, canReadReasons);

  const reasonOptionsForType = useMemo<RewardPenaltyReasonTemplateRef[]>(() => {
    const activeItems: RewardPenaltyReasonTemplateRef[] = (reasonsQuery.data?.items ?? []).map(
      (item) => ({
        id: item.id,
        type: item.type,
        label: item.label,
        isActive: item.isActive,
      }),
    );

    // Giữ lại lý do mẫu đang gắn trên phiếu cũ nếu lý do đó đã bị ẩn.
    const initialTemplate = initialSlip?.reasonTemplate;
    if (
      initialTemplate &&
      initialTemplate.type === type &&
      !activeItems.some((item) => item.id === initialTemplate.id)
    ) {
      return [initialTemplate, ...activeItems];
    }

    return activeItems;
  }, [initialSlip?.reasonTemplate, reasonsQuery.data?.items, type]);

  const selectedReasonTemplate = useMemo(
    () =>
      selectedReasonId
        ? (reasonOptionsForType.find((item) => item.id === selectedReasonId) ?? null)
        : null,
    [reasonOptionsForType, selectedReasonId],
  );

  const isDirty = useMemo(() => {
    const effectiveBaselineBranch = baselineBranchIdRef.current || branchId;
    if (branchId !== effectiveBaselineBranch) return true;
    if (occurredDate !== initialOccurredDateRef.current) return true;
    if (occurredTime !== initialOccurredTimeRef.current) return true;
    if (payrollMonth !== initialPayrollMonthRef.current) return true;
    if (type !== initialType) return true;
    if (handling !== (initialSlip?.handling ?? 'PAYROLL_ADJUSTMENT')) return true;
    if (orderCode !== (initialSlip?.orderCode ?? '')) return true;
    if (selectedReasonId !== initialReasonId) return true;
    if (reason !== initialReason) return true;

    const currentLinesSerialized = JSON.stringify(
      lines.map((line) => ({
        employeeId: line.employeeId,
        amount: line.amount,
        type: line.type,
        handling: line.handling,
        note: line.note,
      })),
    );
    if (currentLinesSerialized !== initialLinesSerializedRef.current) return true;

    const currentAttachmentsSerialized = JSON.stringify(
      attachments.map((att) => att.storageKey ?? att.fileName),
    );
    if (currentAttachmentsSerialized !== initialAttachmentsSerializedRef.current) {
      return true;
    }
    return false;
  }, [
    attachments,
    branchId,
    handling,
    initialReason,
    initialReasonId,
    initialSlip?.handling,
    initialSlip?.orderCode,
    initialType,
    lines,
    occurredDate,
    occurredTime,
    orderCode,
    payrollMonth,
    reason,
    selectedReasonId,
    type,
  ]);

  useEffect(() => {
    onDirtyChange?.(isDirty);
  }, [isDirty, onDirtyChange]);

  useEffect(() => {
    const urls = objectUrlsRef.current;
    return () => {
      urls.forEach((url) => URL.revokeObjectURL(url));
      urls.clear();
    };
  }, []);

  const pickerEnabled = !isBranchScoped || Boolean(branchId);
  const pickerOptions = {
    branchId: isBranchScoped || filterByBranch ? branchId : undefined,
    pageSize: 100,
  };
  // Danh sách gốc (chưa gõ tìm) dùng để biết đã tải đủ nhân viên của chi nhánh hay chưa
  const baseEmployees = useEmployeeSearch('', pickerEnabled, pickerOptions);
  const employeeOptions = useEmployeeSearch(employeeSearch, pickerEnabled, pickerOptions);
  const baseItems = baseEmployees.items;
  const foundItems = employeeOptions.items;

  // Giữ lại nhân viên đã thấy để người đã tích không mất khi đổi từ khóa
  const [seenEmployees, setSeenEmployees] = useState<Map<string, EmployeeListItem>>(new Map());
  useEffect(() => {
    setSeenEmployees((current) => {
      const incoming = [...baseItems, ...foundItems].filter((emp) => current.get(emp.id) !== emp);
      return incoming.length
        ? new Map([...current, ...incoming.map((emp) => [emp.id, emp] as const)])
        : current;
    });
  }, [baseItems, foundItems]);

  const addedEmployeeIds = useMemo(() => new Set(lines.map((line) => line.employeeId)), [lines]);

  const availableEmployees = useMemo(() => {
    return foundItems.filter((emp) => {
      if (addedEmployeeIds.has(emp.id)) return false;
      if ((isBranchScoped || filterByBranch) && branchId) {
        if (!employeeBelongsToBranch(emp, branchId)) return false;
      }
      return true;
    });
  }, [addedEmployeeIds, branchId, filterByBranch, foundItems, isBranchScoped]);

  const branchListComplete =
    !baseEmployees.isSearching && baseEmployees.total > 0 && baseEmployees.remaining === 0;
  const outOfBranchLineIds = useMemo(() => {
    if (!isBranchScoped || !branchId) return new Set<string>();
    return new Set(
      lines
        .filter((line) => {
          const employee = seenEmployees.get(line.employeeId);
          if (employee) return !employeeBelongsToBranch(employee, branchId);
          return branchListComplete;
        })
        .map((line) => line.employeeId),
    );
  }, [branchId, branchListComplete, isBranchScoped, lines, seenEmployees]);

  const inactiveLines = useMemo(
    () => lines.filter((line) => isInactiveStatus(line.workStatus)),
    [lines],
  );

  const totalAmount = useMemo(
    () =>
      lines.reduce((sum, line) => {
        const parsed = Number(line.amount);
        return sum + (Number.isFinite(parsed) && parsed > 0 ? parsed : 0);
      }, 0),
    [lines],
  );

  const uploadingCount = useMemo(
    () => attachments.filter((att) => att.uploading).length,
    [attachments],
  );

  const createMutation = useCreateRewardPenaltySlip({ silent: true });
  const updateMutation = useUpdateRewardPenaltySlip({ silent: true });
  const submitMutation = useSubmitRewardPenaltySlip({ silent: true });

  const isBusy =
    submittingAction !== null ||
    createMutation.isPending ||
    updateMutation.isPending ||
    submitMutation.isPending;

  const groupLineKeys = useMemo(() => {
    const existing = new Set(lines.map((line) => line.localKey));
    return groupKeys.filter((key) => existing.has(key));
  }, [groupKeys, lines]);

  // Mô tả chia tiền cho nhóm đang tích (nếu có), nếu không thì cho nhóm vừa thêm.
  const groupPreviewCount = pickedEmployeeIds.length || groupLineKeys.length;
  const groupPreview = useMemo(
    () =>
      describeGroupAmounts(groupPreviewCount, Number(groupAmount), groupMode, (value) =>
        formatRewardPenaltyVnd(value),
      ),
    [groupAmount, groupMode, groupPreviewCount],
  );

  useEffect(() => {
    if (!pickerOpen) return;
    const handlePointerDown = (event: MouseEvent) => {
      if (!pickerRef.current?.contains(event.target as Node)) setPickerOpen(false);
    };
    document.addEventListener('mousedown', handlePointerDown);
    return () => document.removeEventListener('mousedown', handlePointerDown);
  }, [pickerOpen]);

  const togglePickedEmployee = (empId: string) => {
    setPickedEmployeeIds((prev) => toggleEmployeePicks(prev, [empId], employeeOptions.isStale));
  };

  const allAvailablePicked =
    availableEmployees.length > 0 &&
    availableEmployees.every((emp) => pickedEmployeeIds.includes(emp.id));

  const toggleAllAvailable = () => {
    const visibleIds = availableEmployees.map((emp) => emp.id);
    setPickedEmployeeIds((prev) => toggleEmployeePicks(prev, visibleIds, employeeOptions.isStale));
  };

  /** Áp số tiền chung cho nhóm vừa thêm khi đổi số tiền hoặc cách chia. */
  const reapplyGroupAmount = (amountText: string, mode: GroupAmountMode) => {
    if (groupLineKeys.length === 0 || !amountText) return;
    const amounts = groupAmounts(groupLineKeys, Number(amountText), mode);
    if (!amounts) return;
    setLines((prev) =>
      prev.map((line) => {
        const next = amounts.get(line.localKey);
        return next === undefined ? line : { ...line, amount: next };
      }),
    );
  };

  const handleAddEmployees = () => {
    const newIds = pickNewEmployeeIds(pickedEmployeeIds, addedEmployeeIds);
    if (newIds.length < pickedEmployeeIds.length) {
      toast.warning('Đã bỏ qua nhân viên đã có trong danh sách');
    }
    const newLines: DraftLine[] = newIds.flatMap((id) => {
      const employee = seenEmployees.get(id);
      if (!employee) return [];
      return [
        {
          localKey: createLocalKey('line'),
          employeeId: employee.id,
          employeeNo: employee.employeeNo,
          fullName: employee.fullName,
          workStatus: employee.workStatus,
          amount: '',
          type: '',
          handling: '',
          note: '',
        },
      ];
    });
    if (newLines.length > 0 && groupAmount) {
      const amounts = groupAmounts(
        newLines.map((line) => line.localKey),
        Number(groupAmount),
        groupMode,
      );
      if (!amounts) {
        toast.error(
          groupMode === 'split'
            ? `Tổng tiền chia đều phải từ ${newLines.length}đ trở lên (mỗi người ít nhất 1đ)`
            : 'Nhập số tiền lớn hơn 0đ cho mỗi người',
        );
        return;
      }
      for (const line of newLines) line.amount = amounts.get(line.localKey) ?? '';
    }
    setPickedEmployeeIds([]);
    setEmployeeSearch('');
    setPickerOpen(false);
    if (newLines.length === 0) return;
    setLines((prev) => [...prev, ...newLines]);
    // Nhóm áp tiền = các NV vừa thêm, theo thứ tự tích (quyết định ai nhận dư 1đ).
    setGroupKeys(newLines.map((line) => line.localKey));
    setFormError(null);
  };

  const handleUpdateLine = (localKey: string, patch: Partial<DraftLine>) => {
    setLines((prev) =>
      prev.map((line) => (line.localKey === localKey ? { ...line, ...patch } : line)),
    );
    // Sửa tay số tiền dòng nào thì dòng đó thôi chịu số tiền chung.
    if (patch.amount !== undefined) {
      setGroupKeys((prev) => prev.filter((key) => key !== localKey));
    }
  };

  const handleRemoveLine = (localKey: string) => {
    setLines((prev) => prev.filter((line) => line.localKey !== localKey));
    setGroupKeys((prev) => prev.filter((key) => key !== localKey));
  };

  const handleFileSelection = async (event: React.ChangeEvent<HTMLInputElement>) => {
    const fileList = Array.from(event.target.files ?? []);
    event.target.value = '';
    if (fileList.length === 0) return;

    const remainingSlots =
      REWARD_PENALTY_UPLOAD_LIMITS.MAX_ATTACHMENTS_PER_SLIP - attachments.length;
    if (remainingSlots <= 0) {
      toast.error(`Tối đa ${REWARD_PENALTY_UPLOAD_LIMITS.MAX_ATTACHMENTS_PER_SLIP} ảnh mỗi phiếu`);
      return;
    }

    const filesToProcess = fileList.slice(0, remainingSlots);
    if (fileList.length > remainingSlots) {
      toast.warning(
        `Chỉ chọn thêm tối đa ${remainingSlots} ảnh (giới hạn ${REWARD_PENALTY_UPLOAD_LIMITS.MAX_ATTACHMENTS_PER_SLIP} ảnh/phiếu)`,
      );
    }

    for (const file of filesToProcess) {
      const check = validateRewardPenaltyImageFile(file);
      if (!check.ok) {
        toast.error(check.error);
        continue;
      }

      const localKey = createLocalKey('att');
      const objectUrl = URL.createObjectURL(file);
      objectUrlsRef.current.add(objectUrl);

      setAttachments((prev) => [
        ...prev,
        {
          localKey,
          fileName: file.name,
          mimeType: check.mimeType,
          sizeBytes: file.size,
          previewUrl: objectUrl,
          isObjectUrl: true,
          uploading: true,
        },
      ]);

      try {
        const uploaded = await uploadRewardPenaltyAttachmentFile(file);
        setAttachments((prev) =>
          prev.map((item) =>
            item.localKey === localKey
              ? {
                  ...item,
                  storageKey: uploaded.storageKey,
                  uploading: false,
                  error: undefined,
                }
              : item,
          ),
        );
      } catch (error) {
        const message = getRewardPenaltyErrorMessage(
          error,
          error instanceof Error ? error.message : 'Tải ảnh thất bại',
        );
        toast.error(`${file.name}: ${message}`);
        setAttachments((prev) =>
          prev.map((item) =>
            item.localKey === localKey ? { ...item, uploading: false, error: message } : item,
          ),
        );
      }
    }
  };

  const handleRemoveAttachment = (localKey: string) => {
    setAttachments((prev) => {
      const target = prev.find((item) => item.localKey === localKey);
      if (target?.isObjectUrl) {
        URL.revokeObjectURL(target.previewUrl);
        objectUrlsRef.current.delete(target.previewUrl);
      }
      return prev.filter((item) => item.localKey !== localKey);
    });
  };

  const validateAndBuildPayload = (): {
    occurredAt: string;
    attachmentsPayload: RewardPenaltyAttachmentInput[];
    createLines: Omit<RewardPenaltyLineInput, 'id'>[];
    updateLines: RewardPenaltyLineInput[];
  } | null => {
    if (!branchId) {
      setFormError('Vui lòng chọn chi nhánh.');
      return null;
    }

    const occurredAt = buildVnIsoDateTime(occurredDate, occurredTime);
    if (!occurredAt) {
      setFormError('Ngày giờ phát sinh không hợp lệ.');
      return null;
    }

    if (!/^\d{4}-(0[1-9]|1[0-2])$/.test(payrollMonth)) {
      setFormError('Tháng lương phải có định dạng YYYY-MM.');
      return null;
    }

    const trimmedReason = reason.trim();
    if (!trimmedReason) {
      setFormError('Vui lòng chọn lý do mẫu hoặc nhập lý do.');
      return null;
    }

    if (trimmedReason.length > 2000) {
      setFormError('Lý do không được vượt quá 2000 ký tự.');
      return null;
    }

    if (lines.length === 0) {
      setFormError('Vui lòng thêm ít nhất 1 nhân viên.');
      return null;
    }

    if (outOfBranchLineIds.size > 0) {
      setFormError('Có nhân viên không thuộc chi nhánh đã chọn. Hãy gỡ trước khi lưu.');
      return null;
    }

    const seenEmployees = new Set<string>();
    const createLines: Omit<RewardPenaltyLineInput, 'id'>[] = [];
    const updateLines: RewardPenaltyLineInput[] = [];

    for (const line of lines) {
      if (seenEmployees.has(line.employeeId)) {
        setFormError(`Trùng nhân viên ${line.fullName} trong phiếu.`);
        return null;
      }
      seenEmployees.add(line.employeeId);

      const parsedAmount = Number(line.amount);
      if (!Number.isFinite(parsedAmount) || parsedAmount <= 0) {
        setFormError(`Số tiền của ${line.fullName} phải lớn hơn 0đ.`);
        return null;
      }

      const baseLine: Omit<RewardPenaltyLineInput, 'id'> = {
        employeeId: line.employeeId,
        amount: parsedAmount,
        type: line.type || null,
        handling: line.handling || null,
        note: line.note.trim() || null,
      };
      createLines.push(baseLine);

      if (line.existingId && line.employeeId === line.originalEmployeeId) {
        updateLines.push({ id: line.existingId, ...baseLine });
      } else {
        updateLines.push(baseLine);
      }
    }

    if (uploadingCount > 0) {
      setFormError('Đang tải ảnh lên, vui lòng chờ hoàn tất.');
      return null;
    }

    const failedAttachment = attachments.find((att) => att.error || !att.storageKey);
    if (failedAttachment) {
      setFormError(
        `Ảnh "${failedAttachment.fileName}" chưa tải xong hoặc lỗi. Hãy gỡ ra trước khi lưu.`,
      );
      return null;
    }

    const attachmentsPayload: RewardPenaltyAttachmentInput[] = attachments.map((att, index) => ({
      storageKey: att.storageKey!,
      fileName: att.fileName,
      mimeType: att.mimeType,
      sizeBytes: att.sizeBytes,
      sortOrder: index,
    }));

    setFormError(null);
    return { occurredAt, attachmentsPayload, createLines, updateLines };
  };

  const handleSave = async (action: 'draft' | 'submit') => {
    if (submitLockRef.current || isBusy) return;

    const built = validateAndBuildPayload();
    if (!built) return;

    submitLockRef.current = true;
    setSubmittingAction(action);

    try {
      const targetId = savedDraftId;
      let saved;

      if (targetId) {
        const updatePayload: UpdateRewardPenaltySlipInput = {
          branchId,
          occurredAt: built.occurredAt,
          payrollMonth,
          type,
          handling,
          orderCode: orderCode.trim() || null,
          reasonId: selectedReasonId,
          reason: reason.trim(),
          lines: built.updateLines,
          attachments: built.attachmentsPayload,
        };
        saved = await updateMutation.mutateAsync({ id: targetId, payload: updatePayload });
      } else {
        const createPayload: CreateRewardPenaltySlipInput = {
          branchId,
          occurredAt: built.occurredAt,
          payrollMonth,
          type,
          handling,
          orderCode: orderCode.trim() || null,
          reasonId: selectedReasonId,
          reason: reason.trim(),
          lines: built.createLines,
          attachments: built.attachmentsPayload,
        };
        saved = await createMutation.mutateAsync(createPayload);
        setSavedDraftId(saved.id);
      }

      if (saved.warnings?.length) {
        setServerWarnings(saved.warnings);
        for (const warning of saved.warnings) {
          toast.warning(warning.message);
        }
      }

      if (action === 'submit') {
        const submitted = await submitMutation.mutateAsync({ id: saved.id });
        toast.success(`Đã gửi phiếu ${submitted.code} chờ kiểm tra`);
        onDirtyChange?.(false);
        if (onSuccess) {
          onSuccess(submitted, 'submit');
        } else {
          router.push(`/dashboard/thuong-phat?slipId=${encodeURIComponent(submitted.id)}`);
        }
        return;
      }

      toast.success(
        isPendingEdit
          ? `Đã cập nhật phiếu ${saved.code}`
          : targetId
            ? `Đã cập nhật phiếu nháp ${saved.code}`
            : `Đã lưu nháp phiếu ${saved.code}`,
      );
      onDirtyChange?.(false);
      if (onSuccess) {
        onSuccess(saved, 'draft');
      } else {
        router.push('/dashboard/thuong-phat');
      }
    } catch (error) {
      const fallback =
        action === 'submit'
          ? 'Không thể lưu hoặc gửi phiếu kiểm tra'
          : 'Không thể lưu phiếu thưởng phạt';
      const message = getRewardPenaltyErrorMessage(error, fallback);
      setFormError(message);
      toast.error(message);
    } finally {
      submitLockRef.current = false;
      setSubmittingAction(null);
    }
  };

  return (
    <form
      onSubmit={(event) => {
        event.preventDefault();
        void handleSave('draft');
      }}
      className="space-y-5"
    >
      {formError ? (
        <div
          role="alert"
          className="flex items-start gap-2.5 rounded-card border border-red-200 bg-red-50/80 p-3.5 text-sm text-red-800"
        >
          <AlertTriangle className="mt-0.5 size-4 shrink-0" />
          <span>{formError}</span>
        </div>
      ) : null}

      {serverWarnings.length > 0 || inactiveLines.length > 0 ? (
        <div
          role="status"
          className="space-y-1 rounded-card border border-amber-200 bg-amber-50/80 p-3.5 text-sm text-amber-900"
        >
          <div className="flex items-center gap-2 font-medium">
            <AlertTriangle className="size-4 shrink-0" />
            <span>Cảnh báo nhân viên đã nghỉ việc</span>
          </div>
          {serverWarnings.length > 0 ? (
            <ul className="list-disc pl-6 text-xs">
              {serverWarnings.map((warning) => (
                <li key={warning.employeeId}>{warning.message}</li>
              ))}
            </ul>
          ) : (
            <ul className="list-disc pl-6 text-xs">
              {inactiveLines.map((line) => (
                <li key={line.localKey}>
                  {line.fullName} ({line.employeeNo}) đang ở trạng thái ngừng làm việc.
                </li>
              ))}
            </ul>
          )}
        </div>
      ) : null}

      {/* Thông tin chung */}
      <section className="rounded-card border border-border bg-card p-5 shadow-card">
        <h2 className="mb-4 text-base font-semibold text-ink">Thông tin phiếu</h2>
        <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
          <div>
            <Label htmlFor="rp-branch">Chi nhánh *</Label>
            <Select
              id="rp-branch"
              value={branchId}
              onChange={(event) => setBranchId(event.target.value)}
              required
            >
              <option value="">Chọn chi nhánh</option>
              {branches.map((branch) => (
                <option key={branch.id} value={branch.id}>
                  {branch.name}
                </option>
              ))}
            </Select>
          </div>

          <div>
            <Label htmlFor="rp-occurred-date">Ngày phát sinh *</Label>
            <div className="grid grid-cols-[1fr_6.5rem] gap-2">
              <Input
                id="rp-occurred-date"
                type="date"
                value={occurredDate}
                onChange={(event) => setOccurredDate(event.target.value)}
                required
              />
              <TimeInput
                id="rp-occurred-time"
                aria-label="Giờ phát sinh"
                showSeconds={false}
                value={occurredTime}
                onChange={setOccurredTime}
                required
              />
            </div>
          </div>

          <div>
            <Label htmlFor="rp-payroll-month">Tháng lương áp dụng *</Label>
            <MonthSelectPicker
              id="rp-payroll-month"
              aria-label="Tháng lương áp dụng"
              value={payrollMonth}
              onChange={(nextValue) => {
                if (nextValue) setPayrollMonth(nextValue);
              }}
              className="w-full"
              triggerClassName="w-full"
            />
          </div>

          <div>
            <Label htmlFor="rp-type">Loại phiếu *</Label>
            <Select
              id="rp-type"
              value={type}
              onChange={(event) => {
                const nextType = event.target.value as RewardPenaltyType;
                setType(nextType);
                if (selectedReasonId) {
                  setSelectedReasonId(null);
                }
              }}
              required
            >
              {REWARD_PENALTY_TYPES.map((itemType) => (
                <option key={itemType} value={itemType}>
                  {REWARD_PENALTY_TYPE_LABELS[itemType]}
                </option>
              ))}
            </Select>
          </div>

          <div>
            <Label htmlFor="rp-handling">Cách xử lý *</Label>
            <Select
              id="rp-handling"
              value={handling}
              onChange={(event) => setHandling(event.target.value as RewardPenaltyHandling)}
              required
            >
              {REWARD_PENALTY_HANDLINGS.map((itemHandling) => (
                <option key={itemHandling} value={itemHandling}>
                  {getRewardPenaltyHandlingLabel(itemHandling, type)}
                </option>
              ))}
            </Select>
          </div>

          <div>
            <Label htmlFor="rp-order-code">Mã đơn hàng</Label>
            <Input
              id="rp-order-code"
              value={orderCode}
              onChange={(event) => setOrderCode(event.target.value)}
              placeholder="Tùy chọn (VD: DH-20261204-001)"
              maxLength={100}
            />
          </div>

          <div className="space-y-2.5 sm:col-span-2 lg:col-span-3">
            {canReadReasons ? (
              <div>
                <Label htmlFor="rp-reason-preset">
                  Gợi ý lý do mẫu ({REWARD_PENALTY_TYPE_LABELS[type]})
                </Label>
                <Select
                  id="rp-reason-preset"
                  aria-label="Chọn lý do mẫu"
                  value={selectedReasonId ?? ''}
                  onChange={(event) => {
                    const nextId = event.target.value || null;
                    setSelectedReasonId(nextId);
                    if (nextId) {
                      const matched = reasonOptionsForType.find((item) => item.id === nextId);
                      if (matched) {
                        setReason(matched.label);
                      }
                    }
                    setFormError(null);
                  }}
                >
                  <option value="">
                    {reasonsQuery.isLoading
                      ? 'Đang tải lý do mẫu…'
                      : '-- Chọn lý do mẫu (hoặc nhập tự do bên dưới) --'}
                  </option>
                  {reasonOptionsForType.map((preset) => (
                    <option key={preset.id} value={preset.id}>
                      {preset.label}
                      {!preset.isActive ? ' (Đã ẩn)' : ''}
                    </option>
                  ))}
                </Select>
                {reasonsQuery.isError ? (
                  <p className="mt-1 text-xs text-amber-700">
                    Không tải được danh mục lý do mẫu. Bạn vẫn có thể nhập lý do tự do bên dưới.
                  </p>
                ) : null}
              </div>
            ) : null}

            <div>
              <Label htmlFor="rp-reason">Lý do *</Label>
              <Textarea
                id="rp-reason"
                value={reason}
                onChange={(event) => {
                  const nextValue = event.target.value;
                  setReason(nextValue);
                  if (selectedReasonId) {
                    const matchedLabel = selectedReasonTemplate?.label.trim();
                    if (!matchedLabel || nextValue.trim() !== matchedLabel) {
                      setSelectedReasonId(null);
                    }
                  }
                  setFormError(null);
                }}
                placeholder="Chọn lý do mẫu ở trên hoặc nhập lý do thưởng / phạt…"
                rows={2}
                maxLength={2000}
                required
              />
              {selectedReasonTemplate ? (
                <p className="mt-1 text-xs text-ink-subtle">
                  {reason.trim() === selectedReasonTemplate.label.trim()
                    ? `Đang dùng lý do mẫu${!selectedReasonTemplate.isActive ? ' (đã ẩn)' : ''}. Chỉnh sửa nội dung trên sẽ chuyển sang lý do tự do.`
                    : `Đang liên kết lý do mẫu "${selectedReasonTemplate.label}"${!selectedReasonTemplate.isActive ? ' (đã ẩn)' : ''}. Chỉnh sửa nội dung trên sẽ chuyển sang lý do tự do.`}
                </p>
              ) : null}
            </div>
          </div>
        </div>
      </section>

      {/* Danh sách nhân viên & số tiền */}
      <section className="space-y-4 rounded-card border border-border bg-card p-5 shadow-card">
        <div className="flex items-center gap-2">
          <h2 className="text-base font-semibold text-ink">Nhân viên & số tiền</h2>
          <Badge tone="neutral">{lines.length} NV</Badge>
        </div>

        {/* Hàng thêm nhân viên: chọn/tìm → Thêm → All → số tiền → cách chia */}
        <div className="space-y-1.5">
          <div className="flex flex-wrap items-center gap-2">
            <div ref={pickerRef} className="relative min-w-56 flex-1">
              <Input
                role="combobox"
                aria-label="Chọn hoặc tìm nhân viên"
                aria-haspopup="listbox"
                aria-expanded={pickerOpen}
                aria-controls="rp-employee-listbox"
                value={employeeSearch}
                onFocus={() => setPickerOpen(true)}
                onClick={() => setPickerOpen(true)}
                onChange={(event) => {
                  setEmployeeSearch(event.target.value);
                  setPickerOpen(true);
                }}
                onKeyDown={(event) => {
                  if (event.key === 'Escape') setPickerOpen(false);
                }}
                placeholder={
                  baseEmployees.isSearching && baseItems.length === 0
                    ? 'Đang tải nhân viên…'
                    : pickedEmployeeIds.length > 0
                      ? `Đã tích ${pickedEmployeeIds.length} NV · gõ để tìm thêm`
                      : 'Chọn hoặc gõ tên, mã NV…'
                }
              />
              {pickerOpen ? (
                <div
                  id="rp-employee-listbox"
                  role="listbox"
                  aria-multiselectable="true"
                  aria-label="Danh sách nhân viên có thể thêm"
                  aria-busy={employeeOptions.isStale}
                  className={`absolute left-0 right-0 z-20 mt-1 max-h-72 overflow-y-auto rounded-xl border border-border bg-card p-1.5 shadow-card-hover ${
                    employeeOptions.isStale ? '[&_label]:cursor-default [&_label]:opacity-50' : ''
                  }`}
                >
                  {availableEmployees.length === 0 ? (
                    <div className="px-2.5 py-2 text-sm text-ink-muted">
                      {employeeOptions.isSearching
                        ? 'Đang tìm nhân viên…'
                        : employeeOptions.isError
                          ? 'Không tải được danh sách nhân viên.'
                          : 'Không còn nhân viên phù hợp'}
                    </div>
                  ) : (
                    <>
                      <label className="flex cursor-pointer items-center gap-2 border-b border-border px-2.5 py-1.5 text-sm font-medium text-ink hover:bg-canvas">
                        <input
                          type="checkbox"
                          checked={allAvailablePicked}
                          disabled={employeeOptions.isStale}
                          onChange={toggleAllAvailable}
                          className="size-4 accent-emerald-600"
                        />
                        <span className="flex-1">Chọn tất cả</span>
                        <span className="text-xs tabular-nums text-ink-subtle">
                          {availableEmployees.length}
                        </span>
                      </label>
                      {availableEmployees.map((emp) => {
                        const order = pickedEmployeeIds.indexOf(emp.id);
                        return (
                          <label
                            key={emp.id}
                            className="flex cursor-pointer items-center gap-2 rounded-lg px-2.5 py-1.5 text-sm text-ink hover:bg-canvas"
                          >
                            <input
                              type="checkbox"
                              checked={order >= 0}
                              disabled={employeeOptions.isStale}
                              onChange={() => togglePickedEmployee(emp.id)}
                              className="size-4 accent-emerald-600"
                            />
                            <span className="flex-1 truncate">
                              {emp.fullName} ({emp.employeeNo})
                              {isInactiveStatus(emp.workStatus) ? ' · Đã nghỉ' : ''}
                            </span>
                            {order >= 0 ? (
                              <span className="text-xs tabular-nums text-ink-subtle">
                                #{order + 1}
                              </span>
                            ) : null}
                          </label>
                        );
                      })}
                      {employeeOptions.remaining > 0 ? (
                        <p className="px-2.5 py-2 text-xs text-ink-muted">
                          Còn {employeeOptions.remaining} nhân viên khác
                        </p>
                      ) : null}
                    </>
                  )}
                </div>
              ) : null}
            </div>

            <Button
              type="button"
              variant="secondary"
              onClick={handleAddEmployees}
              disabled={pickedEmployeeIds.length === 0}
            >
              <UserPlus className="size-4" /> Thêm
              {pickedEmployeeIds.length > 0 ? ` ${pickedEmployeeIds.length}` : ''}
            </Button>

            {!isBranchScoped ? (
              <Button
                type="button"
                variant={filterByBranch ? 'secondary' : 'accent'}
                aria-pressed={!filterByBranch}
                title={
                  filterByBranch
                    ? 'Đang lọc theo chi nhánh của phiếu. Bấm để tìm tất cả nhân viên'
                    : 'Đang tìm tất cả nhân viên. Bấm để chỉ lọc theo chi nhánh của phiếu'
                }
                onClick={() => setFilterByBranch((value) => !value)}
              >
                All
              </Button>
            ) : null}

            <div className="w-40">
              <MoneyInput
                aria-label={groupMode === 'split' ? 'Tổng tiền chia đều' : 'Số tiền mỗi người'}
                placeholder={groupMode === 'split' ? 'Tổng tiền (VND)' : 'Mỗi người (VND)'}
                value={groupAmount}
                onValueChange={(value) => {
                  setGroupAmount(value);
                  reapplyGroupAmount(value, groupMode);
                }}
                className="text-right tabular-nums"
              />
            </div>

            <div
              role="radiogroup"
              aria-label="Cách áp số tiền"
              className="inline-flex h-10 items-center rounded-xl border border-border bg-canvas/50 p-0.5"
            >
              {(
                [
                  ['split', 'Chia đều'],
                  ['bulk', 'Từng người'],
                ] as const
              ).map(([value, label]) => (
                <button
                  key={value}
                  type="button"
                  role="radio"
                  aria-checked={groupMode === value}
                  onClick={() => {
                    setGroupMode(value);
                    reapplyGroupAmount(groupAmount, value);
                  }}
                  className={`h-full rounded-[10px] px-3 text-sm font-medium transition-colors ${
                    groupMode === value
                      ? 'bg-card text-ink shadow-card'
                      : 'text-ink-muted hover:text-ink'
                  }`}
                >
                  {label}
                </button>
              ))}
            </div>
          </div>

          <p className="text-xs text-ink-muted" data-testid="rp-group-preview">
            {groupPreview ??
              (filterByBranch || isBranchScoped
                ? 'Đang lọc nhân viên theo chi nhánh của phiếu.'
                : 'Đang tìm trong tất cả nhân viên.')}
            {groupPreview && groupMode === 'split' ? ' Dư chia 1đ cộng cho người chọn trước.' : ''}
          </p>
        </div>

        {/* Bảng các dòng */}
        {lines.length > 0 ? (
          <div className="overflow-x-auto rounded-xl border border-border">
            <table className="w-full min-w-[34rem] text-sm">
              <thead>
                <tr className="border-b border-border bg-canvas/50 text-left text-xs text-ink-subtle">
                  <th className="px-3 py-2.5 font-medium">Nhân viên</th>
                  <th className="w-48 px-3 py-2.5 font-medium">Số tiền (VND) *</th>
                  <th className="px-3 py-2.5 font-medium">Ghi chú</th>
                  <th className="w-20 px-3 py-2.5 text-right font-medium">Xóa</th>
                </tr>
              </thead>
              <tbody>
                {lines.map((line) => {
                  const outOfBranch = outOfBranchLineIds.has(line.employeeId);
                  return (
                    <tr
                      key={line.localKey}
                      className="border-b border-border align-top last:border-0"
                    >
                      <td className="px-3 py-2.5">
                        <div className="flex flex-wrap items-center gap-1.5">
                          <span className="font-medium text-ink">{line.fullName}</span>
                          {isInactiveStatus(line.workStatus) ? (
                            <Badge tone="amber">Đã nghỉ</Badge>
                          ) : null}
                          {outOfBranch ? <Badge tone="red">Khác chi nhánh</Badge> : null}
                        </div>
                        <div className="text-xs text-ink-subtle">{line.employeeNo}</div>
                      </td>

                      <td className="px-3 py-2.5">
                        <div className="relative">
                          <MoneyInput
                            aria-label={`Số tiền của ${line.fullName}`}
                            value={line.amount}
                            onValueChange={(value) =>
                              handleUpdateLine(line.localKey, { amount: value })
                            }
                            placeholder="0"
                            className="pr-8 text-right tabular-nums"
                            required
                          />
                          <span className="pointer-events-none absolute right-3 top-1/2 -translate-y-1/2 text-xs text-ink-subtle">
                            đ
                          </span>
                        </div>
                      </td>

                      <td className="px-3 py-2.5">
                        <Input
                          aria-label={`Ghi chú của ${line.fullName}`}
                          value={line.note}
                          onChange={(event) =>
                            handleUpdateLine(line.localKey, { note: event.target.value })
                          }
                          placeholder="Ghi chú dòng (tùy chọn)"
                          maxLength={500}
                          className="h-9 text-sm"
                        />
                      </td>

                      <td className="px-3 py-2.5 text-right">
                        <Button
                          type="button"
                          variant="ghost"
                          size="icon"
                          className="h-8 w-8 text-ink-muted hover:text-red-600"
                          aria-label={`Xóa ${line.fullName}`}
                          onClick={() => handleRemoveLine(line.localKey)}
                        >
                          <Trash2 className="size-4" />
                        </Button>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        ) : (
          <div className="rounded-xl border border-dashed border-border py-6 text-center text-sm text-ink-muted">
            Chưa chọn nhân viên nào.
          </div>
        )}

        <div className="flex flex-wrap items-center justify-between gap-2 border-t border-border pt-3">
          <span className="text-sm text-ink-muted">Tổng tiền nhóm</span>
          <span className="text-lg font-bold tabular-nums text-ink">
            {formatRewardPenaltyVnd(totalAmount, { signedType: type })}
          </span>
        </div>
      </section>

      {/* Ảnh đính kèm */}
      <section className="space-y-3 rounded-card border border-border bg-card p-5 shadow-card">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <h2 className="text-base font-semibold text-ink">Ảnh đính kèm</h2>
            <span className="text-xs text-ink-subtle">
              {attachments.length}/{REWARD_PENALTY_UPLOAD_LIMITS.MAX_ATTACHMENTS_PER_SLIP} · JPG,
              PNG, WEBP ≤ 5 MB
            </span>
          </div>

          <div>
            <input
              ref={fileInputRef}
              type="file"
              accept="image/jpeg,image/png,image/webp"
              multiple
              onChange={(event) => void handleFileSelection(event)}
              className="hidden"
            />
            <Button
              type="button"
              variant="secondary"
              size="sm"
              disabled={attachments.length >= REWARD_PENALTY_UPLOAD_LIMITS.MAX_ATTACHMENTS_PER_SLIP}
              onClick={() => fileInputRef.current?.click()}
            >
              <ImagePlus className="size-4" /> Thêm ảnh
            </Button>
          </div>
        </div>

        {attachments.length > 0 ? (
          <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 md:grid-cols-5">
            {attachments.map((att) => (
              <div
                key={att.localKey}
                className="group relative overflow-hidden rounded-xl border border-border bg-canvas/40"
              >
                <div className="relative aspect-square w-full bg-canvas">
                  <Image
                    src={att.previewUrl}
                    alt={att.fileName}
                    fill
                    unoptimized
                    sizes="180px"
                    className="object-cover"
                  />
                  {att.uploading ? (
                    <div className="absolute inset-0 flex items-center justify-center bg-ink/40 text-white">
                      <Loader2 className="size-5 animate-spin" />
                    </div>
                  ) : null}
                  {att.error ? (
                    <div className="absolute inset-0 flex items-center justify-center bg-red-900/60 p-2 text-center text-[11px] font-medium text-white">
                      Lỗi tải ảnh
                    </div>
                  ) : null}
                </div>

                <div className="flex items-center justify-between gap-1 px-2 py-1.5 text-[11px]">
                  <span className="truncate text-ink" title={att.fileName}>
                    {att.fileName}
                  </span>
                  <span className="shrink-0 text-ink-subtle">{formatFileSize(att.sizeBytes)}</span>
                </div>

                <div className="absolute right-1.5 top-1.5 flex gap-1">
                  <button
                    type="button"
                    aria-label={`Xem trước ${att.fileName}`}
                    onClick={() => setPreviewAttachment(att)}
                    className="flex size-7 items-center justify-center rounded-full bg-card/90 text-ink shadow-sm hover:bg-card"
                  >
                    <Eye className="size-3.5" />
                  </button>
                  <button
                    type="button"
                    aria-label={`Xóa ảnh ${att.fileName}`}
                    onClick={() => handleRemoveAttachment(att.localKey)}
                    className="flex size-7 items-center justify-center rounded-full bg-card/90 text-red-600 shadow-sm hover:bg-card"
                  >
                    <X className="size-3.5" />
                  </button>
                </div>
              </div>
            ))}
          </div>
        ) : null}
      </section>

      {/* Thanh hành động */}
      <div
        className={
          inDialog
            ? 'sticky bottom-0 z-10 -mx-6 flex flex-wrap items-center justify-end gap-2.5 border-t border-border bg-card/95 px-6 py-3.5 backdrop-blur-sm'
            : 'flex flex-wrap items-center justify-end gap-2.5'
        }
      >
        <Button
          type="button"
          variant="secondary"
          disabled={isBusy}
          onClick={() => {
            if (onCancel) {
              onCancel();
            } else {
              router.push('/dashboard/thuong-phat');
            }
          }}
        >
          Hủy
        </Button>

        <Button type="submit" variant="secondary" disabled={isBusy || uploadingCount > 0}>
          {submittingAction === 'draft' ? (
            <Loader2 className="size-4 animate-spin" />
          ) : (
            <Save className="size-4" />
          )}
          {isPendingEdit ? 'Lưu' : 'Lưu nháp'}
        </Button>

        {isPendingEdit ? null : (
          <Button
            type="button"
            title="Lưu và gửi kiểm tra"
            aria-label="Lưu và gửi kiểm tra"
            disabled={isBusy || uploadingCount > 0}
            onClick={() => void handleSave('submit')}
          >
            {submittingAction === 'submit' ? (
              <Loader2 className="size-4 animate-spin" />
            ) : (
              <Send className="size-4" />
            )}
            Gửi kiểm tra
          </Button>
        )}
      </div>

      {/* Hộp thoại xem lớn ảnh */}
      <Dialog
        open={Boolean(previewAttachment)}
        onOpenChange={(open) => {
          if (!open) setPreviewAttachment(null);
        }}
      >
        <DialogContent className="max-w-2xl p-4">
          <DialogTitle className="pr-10 text-base">
            {previewAttachment?.fileName ?? 'Xem ảnh'}
          </DialogTitle>
          <DialogDescription className="sr-only">
            Xem trước ảnh đính kèm của phiếu thưởng phạt.
          </DialogDescription>
          {previewAttachment ? (
            <div className="relative mt-3 h-[min(65dvh,32rem)] w-full overflow-hidden rounded-xl bg-canvas">
              <Image
                src={previewAttachment.previewUrl}
                alt={previewAttachment.fileName}
                fill
                unoptimized
                sizes="(max-width: 768px) 100vw, 640px"
                className="object-contain"
              />
            </div>
          ) : null}
        </DialogContent>
      </Dialog>
    </form>
  );
}
