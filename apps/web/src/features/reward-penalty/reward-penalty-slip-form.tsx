'use client';

import { useEffect, useMemo, useRef, useState } from 'react';
import Image from 'next/image';
import { useRouter } from 'next/navigation';
import {
  AlertTriangle,
  ChevronDown,
  Eye,
  ImagePlus,
  Loader2,
  Save,
  Send,
  SlidersHorizontal,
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
import { useEmployeeBranches, useEmployees } from '@/features/employees/api';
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
import { MonthSelectPicker } from './month-select-picker';
import { groupAmounts, pickNewEmployeeIds, type GroupAmountMode } from './group-amounts';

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
  showOverrides: boolean;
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
    showOverrides: Boolean(line.type || line.handling || line.note),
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
  const [filterByBranch, setFilterByBranch] = useState(isBranchScoped);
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
    if (isBranchScoped) {
      setFilterByBranch(true);
    }
  }, [isBranchScoped]);

  useEffect(() => {
    const urls = objectUrlsRef.current;
    return () => {
      urls.forEach((url) => URL.revokeObjectURL(url));
      urls.clear();
    };
  }, []);

  const employeesQuery = useEmployees(
    {
      pageSize: 100,
      branchId: isBranchScoped ? branchId || undefined : undefined,
      sortBy: 'fullName',
      sortOrder: 'asc',
    },
    !isBranchScoped || Boolean(branchId),
  );

  const allEmployees = useMemo(
    () => employeesQuery.data?.items ?? [],
    [employeesQuery.data?.items],
  );

  const addedEmployeeIds = useMemo(() => new Set(lines.map((line) => line.employeeId)), [lines]);

  const availableEmployees = useMemo(() => {
    const q = employeeSearch.trim().toLowerCase();
    return allEmployees.filter((emp) => {
      if (addedEmployeeIds.has(emp.id)) return false;
      if ((isBranchScoped || filterByBranch) && branchId) {
        if (!employeeBelongsToBranch(emp, branchId)) return false;
      }
      if (q) {
        const text = `${emp.fullName} ${emp.employeeNo}`.toLowerCase();
        if (!text.includes(q)) return false;
      }
      return true;
    });
  }, [addedEmployeeIds, allEmployees, branchId, employeeSearch, filterByBranch, isBranchScoped]);

  const outOfBranchLineIds = useMemo(() => {
    if (!isBranchScoped || !branchId || allEmployees.length === 0) return new Set<string>();
    const validIds = new Set(
      allEmployees.filter((emp) => employeeBelongsToBranch(emp, branchId)).map((emp) => emp.id),
    );
    return new Set(
      lines.filter((line) => !validIds.has(line.employeeId)).map((line) => line.employeeId),
    );
  }, [allEmployees, branchId, isBranchScoped, lines]);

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

  const groupPreviewTotal = useMemo(() => {
    const parsed = Number(groupAmount);
    if (!Number.isSafeInteger(parsed) || parsed <= 0) return 0;
    return groupMode === 'split' ? parsed : parsed * groupLineKeys.length;
  }, [groupAmount, groupLineKeys.length, groupMode]);

  const togglePickedEmployee = (empId: string) => {
    setPickedEmployeeIds((prev) =>
      prev.includes(empId) ? prev.filter((id) => id !== empId) : [...prev, empId],
    );
  };

  const handleAddEmployees = () => {
    const newIds = pickNewEmployeeIds(pickedEmployeeIds, addedEmployeeIds);
    if (newIds.length < pickedEmployeeIds.length) {
      toast.warning('Đã bỏ qua nhân viên đã có trong danh sách');
    }
    const employeeById = new Map(allEmployees.map((emp) => [emp.id, emp]));
    const newLines: DraftLine[] = newIds.flatMap((id) => {
      const employee = employeeById.get(id);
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
          showOverrides: false,
        },
      ];
    });
    setPickedEmployeeIds([]);
    setPickerOpen(false);
    if (newLines.length === 0) return;
    setLines((prev) => [...prev, ...newLines]);
    // Nhóm áp tiền = các NV vừa thêm, theo thứ tự tích.
    setGroupKeys(newLines.map((line) => line.localKey));
    setFormError(null);
  };

  const toggleGroupLine = (localKey: string) => {
    setGroupKeys((prev) =>
      prev.includes(localKey) ? prev.filter((key) => key !== localKey) : [...prev, localKey],
    );
  };

  const handleApplyGroupAmount = () => {
    if (groupLineKeys.length === 0) {
      toast.error('Chưa chọn nhân viên nào trong nhóm áp tiền');
      return;
    }
    const amounts = groupAmounts(groupLineKeys, Number(groupAmount), groupMode);
    if (!amounts) {
      toast.error(
        groupMode === 'split'
          ? `Tổng tiền chia đều phải từ ${groupLineKeys.length}đ trở lên (mỗi người ít nhất 1đ)`
          : 'Nhập số tiền lớn hơn 0đ cho mỗi người',
      );
      return;
    }
    setLines((prev) =>
      prev.map((line) => {
        const next = amounts.get(line.localKey);
        return next === undefined ? line : { ...line, amount: next };
      }),
    );
    setFormError(null);
  };

  const handleUpdateLine = (localKey: string, patch: Partial<DraftLine>) => {
    setLines((prev) =>
      prev.map((line) => (line.localKey === localKey ? { ...line, ...patch } : line)),
    );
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
        targetId ? `Đã cập nhật phiếu nháp ${saved.code}` : `Đã lưu nháp phiếu ${saved.code}`,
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
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-2">
            <h2 className="text-base font-semibold text-ink">Nhân viên & số tiền</h2>
            <Badge tone="neutral">{lines.length} NV</Badge>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <Select
              aria-label="Cách áp số tiền chung"
              value={groupMode}
              onChange={(event) => setGroupMode(event.target.value as GroupAmountMode)}
              className="h-9 w-36 text-sm"
            >
              <option value="split">Chia đều</option>
              <option value="bulk">Hàng loạt</option>
            </Select>
            <div className="w-40">
              <MoneyInput
                aria-label="Số tiền áp chung"
                placeholder={groupMode === 'split' ? 'Tổng tiền (VND)' : 'Mỗi người (VND)'}
                value={groupAmount}
                onValueChange={setGroupAmount}
              />
            </div>
            <Button
              type="button"
              variant="secondary"
              size="sm"
              title="Áp số tiền cho các nhân viên đã chọn trong nhóm"
              aria-label="Áp số tiền cho nhóm đã chọn"
              onClick={handleApplyGroupAmount}
              disabled={groupLineKeys.length === 0}
            >
              Áp cho {groupLineKeys.length} NV đã chọn
            </Button>
          </div>
        </div>

        {groupLineKeys.length > 0 && groupPreviewTotal > 0 ? (
          <p className="text-xs text-ink-muted" data-testid="rp-group-preview">
            {groupMode === 'split'
              ? `Chia đều tổng ${formatRewardPenaltyVnd(groupPreviewTotal)} cho ${groupLineKeys.length} NV (dư chia 1đ lần lượt theo thứ tự chọn).`
              : `Mỗi NV nhận ${formatRewardPenaltyVnd(Number(groupAmount))} · tổng ${formatRewardPenaltyVnd(groupPreviewTotal)} cho ${groupLineKeys.length} NV.`}{' '}
            Các dòng không chọn giữ nguyên.
          </p>
        ) : null}

        {/* Bộ chọn thêm nhân viên */}
        <div className="flex flex-wrap items-center gap-2.5 rounded-xl border border-border bg-canvas/50 p-3">
          <Input
            value={employeeSearch}
            onChange={(event) => setEmployeeSearch(event.target.value)}
            placeholder="Tìm tên hoặc mã NV…"
            aria-label="Tìm nhân viên để thêm"
            className="w-full sm:w-48"
          />

          <div className="relative min-w-52 flex-1">
            <button
              type="button"
              aria-label="Chọn nhân viên"
              aria-haspopup="listbox"
              aria-expanded={pickerOpen}
              onClick={() => setPickerOpen((open) => !open)}
              className="flex h-10 w-full items-center justify-between gap-2 rounded-xl border border-border bg-card px-3 text-left text-sm text-ink"
            >
              <span className="truncate">
                {employeesQuery.isLoading
                  ? 'Đang tải danh sách nhân viên…'
                  : pickedEmployeeIds.length > 0
                    ? `Đã tích ${pickedEmployeeIds.length} nhân viên`
                    : availableEmployees.length > 0
                      ? `Chọn nhân viên (${availableEmployees.length})`
                      : 'Không còn nhân viên phù hợp'}
              </span>
              <ChevronDown className="size-4 shrink-0 text-ink-subtle" />
            </button>
            {pickerOpen ? (
              <div
                role="listbox"
                aria-multiselectable="true"
                aria-label="Danh sách nhân viên có thể thêm"
                className="absolute left-0 right-0 z-20 mt-1 max-h-72 overflow-y-auto rounded-xl border border-border bg-card p-1.5 shadow-card-hover"
              >
                {availableEmployees.length === 0 ? (
                  <div className="px-2.5 py-2 text-sm text-ink-muted">
                    Không còn nhân viên phù hợp
                  </div>
                ) : (
                  availableEmployees.map((emp) => {
                    const order = pickedEmployeeIds.indexOf(emp.id);
                    return (
                      <label
                        key={emp.id}
                        className="flex cursor-pointer items-center gap-2 rounded-lg px-2.5 py-1.5 text-sm text-ink hover:bg-canvas"
                      >
                        <input
                          type="checkbox"
                          checked={order >= 0}
                          onChange={() => togglePickedEmployee(emp.id)}
                          className="size-4 accent-emerald-600"
                        />
                        <span className="flex-1 truncate">
                          {emp.fullName} ({emp.employeeNo})
                          {isInactiveStatus(emp.workStatus) ? ' · Đã nghỉ' : ''}
                        </span>
                        {order >= 0 ? (
                          <span className="text-xs tabular-nums text-ink-subtle">#{order + 1}</span>
                        ) : null}
                      </label>
                    );
                  })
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
            <UserPlus className="size-4" /> Thêm{' '}
            {pickedEmployeeIds.length > 0 ? `${pickedEmployeeIds.length} ` : ''}NV
          </Button>

          {!isBranchScoped ? (
            <label className="ml-auto flex cursor-pointer items-center gap-2 text-xs text-ink-muted">
              <input
                type="checkbox"
                checked={filterByBranch}
                onChange={(event) => setFilterByBranch(event.target.checked)}
                className="size-4 accent-emerald-600"
              />
              <span>Chỉ chi nhánh đang chọn</span>
            </label>
          ) : null}
        </div>

        {/* Bảng các dòng */}
        {lines.length > 0 ? (
          <div className="overflow-x-auto rounded-xl border border-border">
            <table className="w-full min-w-[34rem] text-sm">
              <thead>
                <tr className="border-b border-border bg-canvas/50 text-left text-xs text-ink-subtle">
                  <th className="w-10 px-3 py-2.5 font-medium">
                    <input
                      type="checkbox"
                      aria-label="Chọn tất cả vào nhóm áp tiền"
                      checked={groupLineKeys.length === lines.length}
                      onChange={(event) =>
                        setGroupKeys(event.target.checked ? lines.map((line) => line.localKey) : [])
                      }
                      className="size-4 accent-emerald-600"
                    />
                  </th>
                  <th className="px-3 py-2.5 font-medium">Nhân viên</th>
                  <th className="w-48 px-3 py-2.5 font-medium">Số tiền (VND) *</th>
                  <th className="px-3 py-2.5 font-medium">Ghi chú / Tùy chỉnh</th>
                  <th className="w-20 px-3 py-2.5 text-right font-medium">Xóa</th>
                </tr>
              </thead>
              <tbody>
                {lines.map((line) => {
                  const effectiveLineType = line.type || type;
                  const outOfBranch = outOfBranchLineIds.has(line.employeeId);
                  return (
                    <tr
                      key={line.localKey}
                      className="border-b border-border align-top last:border-0"
                    >
                      <td className="px-3 py-3">
                        <input
                          type="checkbox"
                          aria-label={`Chọn ${line.fullName} vào nhóm áp tiền`}
                          checked={groupLineKeys.includes(line.localKey)}
                          onChange={() => toggleGroupLine(line.localKey)}
                          className="size-4 accent-emerald-600"
                        />
                      </td>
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
                        <div className="space-y-2">
                          <div className="flex items-center gap-2">
                            <Input
                              aria-label={`Ghi chú của ${line.fullName}`}
                              value={line.note}
                              onChange={(event) =>
                                handleUpdateLine(line.localKey, { note: event.target.value })
                              }
                              placeholder="Ghi chú dòng (tùy chọn)"
                              maxLength={500}
                              className="h-8 text-xs"
                            />
                            <Button
                              type="button"
                              variant={line.showOverrides ? 'accent' : 'ghost'}
                              size="icon"
                              className="h-8 w-8 shrink-0"
                              title="Tùy chỉnh loại / cách xử lý riêng cho dòng"
                              aria-label={`Tùy chỉnh riêng cho ${line.fullName}`}
                              onClick={() =>
                                handleUpdateLine(line.localKey, {
                                  showOverrides: !line.showOverrides,
                                })
                              }
                            >
                              <SlidersHorizontal className="size-3.5" />
                            </Button>
                          </div>

                          {line.showOverrides ? (
                            <div className="grid gap-2 sm:grid-cols-2">
                              <Select
                                aria-label={`Loại riêng của ${line.fullName}`}
                                value={line.type}
                                onChange={(event) =>
                                  handleUpdateLine(line.localKey, {
                                    type: event.target.value as RewardPenaltyType | '',
                                  })
                                }
                                className="h-8 text-xs"
                              >
                                <option value="">
                                  Loại: theo phiếu ({REWARD_PENALTY_TYPE_LABELS[type]})
                                </option>
                                {REWARD_PENALTY_TYPES.map((itemType) => (
                                  <option key={itemType} value={itemType}>
                                    {REWARD_PENALTY_TYPE_LABELS[itemType]}
                                  </option>
                                ))}
                              </Select>

                              <Select
                                aria-label={`Cách xử lý riêng của ${line.fullName}`}
                                value={line.handling}
                                onChange={(event) =>
                                  handleUpdateLine(line.localKey, {
                                    handling: event.target.value as RewardPenaltyHandling | '',
                                  })
                                }
                                className="h-8 text-xs"
                              >
                                <option value="">
                                  Xử lý: theo phiếu (
                                  {getRewardPenaltyHandlingLabel(handling, effectiveLineType)})
                                </option>
                                {REWARD_PENALTY_HANDLINGS.map((itemHandling) => (
                                  <option key={itemHandling} value={itemHandling}>
                                    {getRewardPenaltyHandlingLabel(itemHandling, effectiveLineType)}
                                  </option>
                                ))}
                              </Select>
                            </div>
                          ) : null}
                        </div>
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
          Lưu nháp
        </Button>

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
