'use client';

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Globe2, ImagePlus, Languages, X } from 'lucide-react';
import { toast } from 'sonner';
import { Input } from '@/components/ui/input';
import { Select } from '@/components/ui/select';
import { Textarea } from '@/components/ui/textarea';
import { COMPANY_TIMEZONE } from '@/lib/vn-time';
import {
  type CompanySettingResponse,
  type UpdateCompanySettingPayload,
  useCompanySetting,
  useUpdateCompanySetting,
} from './api';
import {
  SettingsCard,
  SettingsField,
  SettingsSwitchRow,
  extractApiErrorMessage,
  formatTimeHHMM,
  type RegisterSettingsForm,
} from './ui';

const COMMON_TIMEZONE_OPTIONS: ReadonlyArray<{ value: string; label: string }> = [
  { value: 'Asia/Ho_Chi_Minh', label: 'Asia/Ho_Chi_Minh (Việt Nam · UTC+7)' },
  { value: 'Asia/Bangkok', label: 'Asia/Bangkok (Thái Lan · UTC+7)' },
  { value: 'Asia/Singapore', label: 'Asia/Singapore (Singapore · UTC+8)' },
  { value: 'Asia/Shanghai', label: 'Asia/Shanghai (Trung Quốc · UTC+8)' },
  { value: 'Asia/Tokyo', label: 'Asia/Tokyo (Nhật Bản · UTC+9)' },
  { value: 'Asia/Seoul', label: 'Asia/Seoul (Hàn Quốc · UTC+9)' },
  { value: 'UTC', label: 'UTC (Giờ phối hợp quốc tế · UTC+0)' },
];

const TAX_CODE_PATTERN = /^[0-9A-Za-z\-\s]{1,32}$/;
const PHONE_PATTERN = /^[0-9+\-\s().]{6,32}$/;
const EMAIL_PATTERN = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const MAX_FOOTER_NOTE_LENGTH = 500;

interface CompanyFormState {
  companyName: string;
  taxCode: string;
  phone: string;
  email: string;
  address: string;
  locale: 'vi-VN' | 'en-US';
  currency: 'VND' | 'USD';
  weekStartsOn: number;
  timezone: string;
  showCompanyTaxOnPayslip: boolean;
  payslipFooterNote: string;
  logo?: string;
  removeLogo?: boolean;
  shareImage?: string;
  removeShareImage?: boolean;
}

interface CompanyFieldErrors {
  companyName?: string;
  taxCode?: string;
  phone?: string;
  email?: string;
  address?: string;
  timezone?: string;
  payslipFooterNote?: string;
}

const INITIAL_COMPANY_FORM: CompanyFormState = {
  companyName: '',
  taxCode: '',
  phone: '',
  email: '',
  address: '',
  locale: 'vi-VN',
  currency: 'VND',
  weekStartsOn: 1,
  timezone: COMPANY_TIMEZONE,
  showCompanyTaxOnPayslip: true,
  payslipFooterNote: '',
};

function toCompanyFormState(company: CompanySettingResponse): CompanyFormState {
  return {
    companyName: company.companyName ?? '',
    taxCode: company.taxCode ?? '',
    phone: company.phone ?? '',
    email: company.email ?? '',
    address: company.address ?? '',
    locale: company.locale ?? 'vi-VN',
    currency: company.currency ?? 'VND',
    weekStartsOn: company.weekStartsOn ?? 1,
    timezone: company.timezone?.trim() || COMPANY_TIMEZONE,
    showCompanyTaxOnPayslip: company.showCompanyTaxOnPayslip ?? true,
    payslipFooterNote: company.payslipFooterNote ?? '',
  };
}

function companyFormEquals(a: CompanyFormState, b: CompanyFormState): boolean {
  return (
    a.companyName === b.companyName &&
    a.taxCode === b.taxCode &&
    a.phone === b.phone &&
    a.email === b.email &&
    a.address === b.address &&
    a.locale === b.locale &&
    a.currency === b.currency &&
    a.weekStartsOn === b.weekStartsOn &&
    a.timezone === b.timezone &&
    a.showCompanyTaxOnPayslip === b.showCompanyTaxOnPayslip &&
    a.payslipFooterNote === b.payslipFooterNote &&
    Boolean(a.logo) === Boolean(b.logo) &&
    a.logo === b.logo &&
    Boolean(a.removeLogo) === Boolean(b.removeLogo) &&
    Boolean(a.shareImage) === Boolean(b.shareImage) &&
    a.shareImage === b.shareImage &&
    Boolean(a.removeShareImage) === Boolean(b.removeShareImage)
  );
}

function validateCompanyForm(form: CompanyFormState): CompanyFieldErrors {
  const errors: CompanyFieldErrors = {};

  if (!form.companyName.trim()) {
    errors.companyName = 'Vui lòng nhập tên công ty.';
  }

  const taxCode = form.taxCode.trim();
  if (taxCode) {
    if (taxCode.length > 32 || !TAX_CODE_PATTERN.test(taxCode)) {
      errors.taxCode =
        'Mã số thuế chỉ gồm chữ, số, dấu gạch ngang hoặc khoảng trắng (tối đa 32 ký tự).';
    }
  }

  const phone = form.phone.trim();
  if (phone) {
    if (phone.length < 6 || phone.length > 32 || !PHONE_PATTERN.test(phone)) {
      errors.phone =
        'Số điện thoại gồm 6–32 ký tự hợp lệ (chữ số, +, -, khoảng trắng, dấu ngoặc hoặc chấm).';
    }
  }

  const email = form.email.trim();
  if (email) {
    if (email.length > 120 || !EMAIL_PATTERN.test(email)) {
      errors.email = 'Email liên hệ chưa đúng định dạng (tối đa 120 ký tự).';
    }
  }

  if (form.address.trim().length > 300) {
    errors.address = 'Địa chỉ trụ sở tối đa 300 ký tự.';
  }

  if (!form.timezone.trim()) {
    errors.timezone = 'Vui lòng chọn múi giờ hợp lệ.';
  }

  if (form.payslipFooterNote.trim().length > MAX_FOOTER_NOTE_LENGTH) {
    errors.payslipFooterNote = `Ghi chú chân phiếu lương tối đa ${MAX_FOOTER_NOTE_LENGTH} ký tự.`;
  }

  return errors;
}

export function CompanySettingsSection({
  canRead,
  canUpdate,
  registerForm,
}: {
  canRead: boolean;
  canUpdate: boolean;
  registerForm: RegisterSettingsForm;
}) {
  const { data: company, isLoading, isError } = useCompanySetting(canRead);
  const updateCompany = useUpdateCompanySetting();

  const [form, setForm] = useState<CompanyFormState>(INITIAL_COMPANY_FORM);
  const [savedForm, setSavedForm] = useState<CompanyFormState>(INITIAL_COMPANY_FORM);
  const [fieldErrors, setFieldErrors] = useState<CompanyFieldErrors>({});
  const [logoPreview, setLogoPreview] = useState<string | null>(null);
  const [logoError, setLogoError] = useState('');
  const [shareImagePreview, setShareImagePreview] = useState<string | null>(null);
  const [shareImageError, setShareImageError] = useState('');
  const [savedAt, setSavedAt] = useState<string | null>(null);

  useEffect(() => {
    if (!company) return;
    const next = toCompanyFormState(company);
    setForm(next);
    setSavedForm(next);
    setFieldErrors({});
    setLogoPreview(company.logoUrl ?? null);
    setShareImagePreview(company.shareImageUrl ?? null);
    setSavedAt(formatTimeHHMM(company.updatedAt));
  }, [company]);

  const timezoneOptions = useMemo(() => {
    const extraTimezones = new Set<string>();
    const savedTz = savedForm.timezone.trim();
    const currentTz = form.timezone.trim();
    const known = new Set(COMMON_TIMEZONE_OPTIONS.map((item) => item.value));

    if (savedTz && !known.has(savedTz)) extraTimezones.add(savedTz);
    if (currentTz && !known.has(currentTz)) extraTimezones.add(currentTz);

    return [
      ...Array.from(extraTimezones).map((tz) => ({ value: tz, label: tz })),
      ...COMMON_TIMEZONE_OPTIONS,
    ];
  }, [form.timezone, savedForm.timezone]);

  const isDirty = useMemo(() => !companyFormEquals(form, savedForm), [form, savedForm]);

  const formRef = useRef(form);
  formRef.current = form;
  const savedFormRef = useRef(savedForm);
  savedFormRef.current = savedForm;

  const clearFieldError = (field: keyof CompanyFieldErrors) => {
    setFieldErrors((prev) => (prev[field] ? { ...prev, [field]: undefined } : prev));
  };

  const handleSave = useCallback(() => {
    if (!canUpdate || isLoading || isError || updateCompany.isPending) return;
    const current = formRef.current;
    const errors = validateCompanyForm(current);
    setFieldErrors(errors);
    const firstError = Object.values(errors).find(Boolean);
    if (firstError) {
      toast.error(firstError);
      return;
    }

    const resolvedTimezone =
      current.timezone.trim() || savedFormRef.current.timezone.trim() || COMPANY_TIMEZONE;
    const timezoneChanged = resolvedTimezone !== savedFormRef.current.timezone.trim();

    const payload: UpdateCompanySettingPayload = {
      companyName: current.companyName.trim(),
      taxCode: current.taxCode.trim() || null,
      phone: current.phone.trim() || null,
      email: current.email.trim() ? current.email.trim().toLowerCase() : null,
      address: current.address.trim() || null,
      locale: current.locale,
      currency: current.currency,
      weekStartsOn: current.weekStartsOn,
      timezone: resolvedTimezone,
      showCompanyTaxOnPayslip: current.showCompanyTaxOnPayslip,
      payslipFooterNote: current.payslipFooterNote.trim() || null,
      ...(current.logo ? { logo: current.logo } : {}),
      ...(current.removeLogo ? { removeLogo: true } : {}),
      ...(current.shareImage ? { shareImage: current.shareImage } : {}),
      ...(current.removeShareImage ? { removeShareImage: true } : {}),
    };

    updateCompany.mutate(payload, {
      onSuccess: (updated) => {
        const clean = toCompanyFormState(updated);
        setForm(clean);
        setSavedForm(clean);
        setFieldErrors({});
        setLogoPreview(updated.logoUrl ?? null);
        setShareImagePreview(updated.shareImageUrl ?? null);
        setSavedAt(formatTimeHHMM(new Date()));
        toast.success(
          timezoneChanged
            ? 'Đã lưu cài đặt công ty. Các phiếu lương nháp đã được đánh dấu tính lại.'
            : 'Đã lưu cài đặt công ty.',
        );
      },
      onError: (error) => {
        toast.error(extractApiErrorMessage(error, 'Không thể lưu cài đặt công ty.'));
      },
    });
  }, [canUpdate, isError, isLoading, updateCompany]);

  const handleReset = useCallback(() => {
    setForm(savedForm);
    setFieldErrors({});
    setLogoPreview(company?.logoUrl ?? null);
    setShareImagePreview(company?.shareImageUrl ?? null);
    setLogoError('');
    setShareImageError('');
  }, [company?.logoUrl, company?.shareImageUrl, savedForm]);

  useEffect(() => {
    registerForm({
      hasSaveBar: canUpdate && !isError,
      isDirty: canUpdate && isDirty,
      isSaving: updateCompany.isPending,
      savedAt,
      save: handleSave,
      reset: handleReset,
    });
  }, [
    canUpdate,
    handleReset,
    handleSave,
    isDirty,
    isError,
    registerForm,
    savedAt,
    updateCompany.isPending,
  ]);

  const selectLogo = (file?: File) => {
    if (!canUpdate || !file) return;
    if (!file.type.startsWith('image/')) {
      setLogoError('Chỉ hỗ trợ ảnh PNG, JPG hoặc WEBP.');
      return;
    }
    if (file.size > 2 * 1024 * 1024) {
      setLogoError('Logo tối đa 2 MB.');
      return;
    }
    const reader = new FileReader();
    reader.onload = () => {
      const rawDataUrl = String(reader.result);
      const applyLogo = (logo: string) => {
        setLogoPreview(logo);
        setForm((prev) => ({ ...prev, logo, removeLogo: false }));
        setLogoError('');
      };

      // Normalize WebP uploads to PNG so server-side PWA icon rendering works uniformly.
      if (file.type === 'image/webp') {
        const image = new window.Image();
        image.onload = () => {
          const canvas = document.createElement('canvas');
          canvas.width = Math.max(1, image.naturalWidth);
          canvas.height = Math.max(1, image.naturalHeight);
          const context = canvas.getContext('2d');
          if (!context) {
            applyLogo(rawDataUrl);
            return;
          }
          context.drawImage(image, 0, 0, canvas.width, canvas.height);
          applyLogo(canvas.toDataURL('image/png'));
        };
        image.onerror = () => applyLogo(rawDataUrl);
        image.src = rawDataUrl;
        return;
      }

      applyLogo(rawDataUrl);
    };
    reader.onerror = () => setLogoError('Không thể đọc tệp logo. Vui lòng thử lại.');
    reader.readAsDataURL(file);
  };

  const selectShareImage = (file?: File) => {
    if (!canUpdate || !file) return;
    if (!['image/png', 'image/jpeg', 'image/webp'].includes(file.type)) {
      setShareImageError('Chỉ hỗ trợ ảnh PNG, JPG hoặc WEBP.');
      return;
    }
    if (file.size > 2 * 1024 * 1024) {
      setShareImageError('Ảnh xem trước tối đa 2 MB.');
      return;
    }
    const reader = new FileReader();
    reader.onload = () => {
      const image = new window.Image();
      image.onload = () => {
        const scale = Math.min(1, 1200 / image.naturalWidth, 630 / image.naturalHeight);
        const canvas = document.createElement('canvas');
        canvas.width = Math.max(1, Math.round(image.naturalWidth * scale));
        canvas.height = Math.max(1, Math.round(image.naturalHeight * scale));
        const context = canvas.getContext('2d');
        if (!context) {
          setShareImageError('Không thể xử lý ảnh. Vui lòng thử lại.');
          return;
        }
        context.drawImage(image, 0, 0, canvas.width, canvas.height);
        const shareImage = canvas.toDataURL('image/jpeg', 0.88);
        setShareImagePreview(shareImage);
        setForm((prev) => ({ ...prev, shareImage, removeShareImage: false }));
        setShareImageError('');
      };
      image.onerror = () =>
        setShareImageError('Không đọc được ảnh. Vui lòng thử tệp PNG, JPG hoặc WEBP khác.');
      image.src = String(reader.result);
    };
    reader.onerror = () => setShareImageError('Không thể đọc ảnh. Vui lòng thử lại.');
    reader.readAsDataURL(file);
  };

  if (isError) {
    return (
      <div className="rounded-card border border-red-200 bg-red-50/70 p-4 text-sm text-red-700">
        Không thể tải cài đặt công ty. Hãy kiểm tra quyền truy cập của tài khoản.
      </div>
    );
  }

  return (
    <div className="space-y-4">
      <form
        onSubmit={(event) => {
          event.preventDefault();
          handleSave();
        }}
        className="space-y-4"
      >
        <fieldset disabled={!canUpdate || isLoading} className="min-w-0 space-y-4">
          {/* Card 1: Nhận diện & Tên công ty */}
          <SettingsCard
            title="Nhận diện & Tên công ty"
            subtitle="Logo hiển thị ở thanh điều hướng, phiếu lương và ảnh xem trước khi chia sẻ liên kết."
          >
            <div className="space-y-4">
              <div className="grid gap-4 sm:grid-cols-2">
                <div className="flex flex-col items-center justify-between gap-3 rounded-2xl border border-dashed border-border bg-canvas/60 p-4 text-center">
                  {logoPreview ? (
                    // eslint-disable-next-line @next/next/no-img-element
                    <img
                      src={logoPreview}
                      alt="Logo công ty"
                      className="size-24 rounded-2xl border border-border bg-card object-contain p-2"
                    />
                  ) : (
                    <span className="flex size-24 items-center justify-center rounded-2xl bg-ink text-3xl font-semibold text-white">
                      {form.companyName.trim().charAt(0).toUpperCase() || 'C'}
                    </span>
                  )}
                  <p className="text-xs text-ink-subtle">PNG, JPG, WEBP · Tối đa 2MB</p>
                  {canUpdate ? (
                    <div className="flex items-center justify-center gap-2">
                      <label className="inline-flex cursor-pointer items-center gap-2 rounded-xl border border-border bg-card px-3 py-2 text-sm font-medium text-ink hover:bg-canvas">
                        <ImagePlus className="size-4" /> Tải logo
                        <input
                          type="file"
                          accept="image/png,image/jpeg,image/webp"
                          className="sr-only"
                          disabled={!canUpdate}
                          onChange={(event) => selectLogo(event.target.files?.[0])}
                        />
                      </label>
                      {logoPreview ? (
                        <button
                          type="button"
                          aria-label="Xóa"
                          title="Xóa"
                          className="inline-flex size-9 items-center justify-center rounded-xl border border-border bg-card text-ink-muted hover:bg-red-50 hover:text-red-600"
                          onClick={() => {
                            setLogoPreview(null);
                            setForm((prev) => ({
                              ...prev,
                              logo: undefined,
                              removeLogo: true,
                            }));
                          }}
                        >
                          <X className="size-4" />
                        </button>
                      ) : null}
                    </div>
                  ) : null}
                  {logoError ? <p className="text-xs text-red-600">{logoError}</p> : null}
                </div>

                <div className="flex flex-col items-center justify-between gap-3 rounded-2xl border border-dashed border-border bg-canvas/60 p-4 text-center">
                  {shareImagePreview ? (
                    // eslint-disable-next-line @next/next/no-img-element
                    <img
                      src={shareImagePreview}
                      alt="Ảnh xem trước khi chia sẻ"
                      className="aspect-[120/63] w-full max-w-60 rounded-xl border border-border bg-card object-contain"
                    />
                  ) : (
                    <div className="flex aspect-[120/63] w-full max-w-60 items-center justify-center rounded-xl border border-dashed border-border bg-card text-xs text-ink-subtle">
                      Chưa cài ảnh xem trước
                    </div>
                  )}
                  <p className="text-xs text-ink-subtle">Tỉ lệ 120:63 · Tối đa 2MB</p>
                  {canUpdate ? (
                    <div className="flex items-center justify-center gap-2">
                      <label className="inline-flex cursor-pointer items-center gap-2 rounded-xl border border-border bg-card px-3 py-2 text-sm font-medium text-ink hover:bg-canvas">
                        <ImagePlus className="size-4" /> Tải ảnh
                        <input
                          type="file"
                          accept="image/png,image/jpeg,image/webp"
                          className="sr-only"
                          disabled={!canUpdate}
                          onChange={(event) => selectShareImage(event.target.files?.[0])}
                        />
                      </label>
                      {shareImagePreview ? (
                        <button
                          type="button"
                          aria-label="Xóa"
                          title="Xóa"
                          className="inline-flex size-9 items-center justify-center rounded-xl border border-border bg-card text-ink-muted hover:bg-red-50 hover:text-red-600"
                          onClick={() => {
                            setShareImagePreview(null);
                            setForm((prev) => ({
                              ...prev,
                              shareImage: undefined,
                              removeShareImage: true,
                            }));
                          }}
                        >
                          <X className="size-4" />
                        </button>
                      ) : null}
                    </div>
                  ) : null}
                  {shareImageError ? (
                    <p className="text-xs text-red-600">{shareImageError}</p>
                  ) : null}
                </div>
              </div>

              <SettingsField label="Tên công ty">
                <Input
                  value={form.companyName}
                  onChange={(event) => {
                    clearFieldError('companyName');
                    setForm((prev) => ({
                      ...prev,
                      companyName: event.target.value,
                    }));
                  }}
                  placeholder="Tên công ty"
                  maxLength={120}
                  required
                />
                {fieldErrors.companyName ? (
                  <span className="block text-xs text-red-600">{fieldErrors.companyName}</span>
                ) : null}
              </SettingsField>
            </div>
          </SettingsCard>

          {/* Card 2: Thông tin pháp lý & liên hệ */}
          <SettingsCard
            title="Thông tin pháp lý & liên hệ"
            subtitle="Dùng để hiển thị trên mẫu in phiếu lương và các chứng từ nội bộ."
          >
            <div className="grid gap-4 sm:grid-cols-2">
              <SettingsField label="Mã số thuế">
                <Input
                  value={form.taxCode}
                  onChange={(event) => {
                    clearFieldError('taxCode');
                    setForm((prev) => ({
                      ...prev,
                      taxCode: event.target.value,
                    }));
                  }}
                  placeholder="Nhập mã số thuế"
                  maxLength={32}
                />
                {fieldErrors.taxCode ? (
                  <span className="block text-xs text-red-600">{fieldErrors.taxCode}</span>
                ) : null}
              </SettingsField>

              <SettingsField label="Số điện thoại">
                <Input
                  type="tel"
                  value={form.phone}
                  onChange={(event) => {
                    clearFieldError('phone');
                    setForm((prev) => ({
                      ...prev,
                      phone: event.target.value,
                    }));
                  }}
                  placeholder="Nhập số điện thoại"
                  maxLength={32}
                />
                {fieldErrors.phone ? (
                  <span className="block text-xs text-red-600">{fieldErrors.phone}</span>
                ) : null}
              </SettingsField>

              <SettingsField label="Email liên hệ" className="sm:col-span-2">
                <Input
                  type="email"
                  value={form.email}
                  onChange={(event) => {
                    clearFieldError('email');
                    setForm((prev) => ({
                      ...prev,
                      email: event.target.value,
                    }));
                  }}
                  placeholder="Nhập email liên hệ"
                  maxLength={120}
                />
                {fieldErrors.email ? (
                  <span className="block text-xs text-red-600">{fieldErrors.email}</span>
                ) : null}
              </SettingsField>

              <SettingsField label="Địa chỉ trụ sở" className="sm:col-span-2">
                <Input
                  value={form.address}
                  onChange={(event) => {
                    clearFieldError('address');
                    setForm((prev) => ({
                      ...prev,
                      address: event.target.value,
                    }));
                  }}
                  placeholder="Số nhà, đường, phường/xã, quận/huyện, tỉnh/thành phố"
                  maxLength={300}
                />
                {fieldErrors.address ? (
                  <span className="block text-xs text-red-600">{fieldErrors.address}</span>
                ) : null}
              </SettingsField>
            </div>
          </SettingsCard>

          {/* Card 3: Khu vực & thời gian */}
          <SettingsCard
            title="Khu vực & thời gian"
            subtitle="Định dạng ngôn ngữ, tiền tệ, lịch tuần và múi giờ chuẩn toàn hệ thống."
          >
            <div className="grid gap-4 sm:grid-cols-2">
              <SettingsField label="Ngôn ngữ">
                <div className="relative flex items-center">
                  <Languages
                    className="pointer-events-none absolute left-3 size-4 text-ink-subtle"
                    aria-hidden="true"
                  />
                  <Select
                    className="pl-9"
                    value={form.locale}
                    onChange={(event) =>
                      setForm((prev) => ({
                        ...prev,
                        locale: event.target.value as CompanyFormState['locale'],
                      }))
                    }
                  >
                    <option value="vi-VN">Tiếng Việt</option>
                    <option value="en-US">English</option>
                  </Select>
                </div>
              </SettingsField>

              <SettingsField label="Tiền tệ">
                <Select
                  value={form.currency}
                  onChange={(event) =>
                    setForm((prev) => ({
                      ...prev,
                      currency: event.target.value as CompanyFormState['currency'],
                    }))
                  }
                >
                  <option value="VND">Việt Nam đồng (VND)</option>
                  <option value="USD">US Dollar (USD)</option>
                </Select>
              </SettingsField>

              <SettingsField label="Ngày bắt đầu tuần">
                <Select
                  value={form.weekStartsOn}
                  onChange={(event) =>
                    setForm((prev) => ({
                      ...prev,
                      weekStartsOn: Number(event.target.value),
                    }))
                  }
                >
                  <option value={1}>Thứ Hai</option>
                  <option value={0}>Chủ Nhật</option>
                </Select>
              </SettingsField>

              <SettingsField
                label="Múi giờ"
                warning="Đổi múi giờ sẽ tự đánh dấu tính lại các phiếu lương nháp."
              >
                <div className="relative flex items-center">
                  <Globe2
                    className="pointer-events-none absolute left-3 size-4 text-ink-subtle"
                    aria-hidden="true"
                  />
                  <Select
                    className="pl-9"
                    value={form.timezone}
                    onChange={(event) => {
                      clearFieldError('timezone');
                      setForm((prev) => ({
                        ...prev,
                        timezone: event.target.value,
                      }));
                    }}
                  >
                    {timezoneOptions.map((option) => (
                      <option key={option.value} value={option.value}>
                        {option.label}
                      </option>
                    ))}
                  </Select>
                </div>
                {fieldErrors.timezone ? (
                  <span className="block text-xs text-red-600">{fieldErrors.timezone}</span>
                ) : null}
              </SettingsField>
            </div>
          </SettingsCard>

          {/* Card 4: Hiển thị trên phiếu lương */}
          <SettingsCard
            title="Hiển thị trên phiếu lương"
            subtitle="Tùy chỉnh thông tin pháp lý và ghi chú cuối trang khi xem hoặc in phiếu lương."
          >
            <div className="space-y-4">
              <SettingsSwitchRow
                label="Hiển thị MST trên phiếu lương"
                description="Khi tắt, mã số thuế công ty sẽ tự động ẩn khỏi mẫu in phiếu lương."
                checked={form.showCompanyTaxOnPayslip}
                disabled={!canUpdate || isLoading}
                onCheckedChange={(checked) =>
                  setForm((prev) => ({
                    ...prev,
                    showCompanyTaxOnPayslip: checked,
                  }))
                }
              />

              <div className="space-y-1.5">
                <div className="flex items-center justify-between gap-2">
                  <label
                    htmlFor="company-payslip-footer-note"
                    className="text-sm font-medium text-ink"
                  >
                    Ghi chú chân phiếu lương
                  </label>
                  <span className="text-xs tabular-nums text-ink-subtle">
                    {form.payslipFooterNote.length}/{MAX_FOOTER_NOTE_LENGTH}
                  </span>
                </div>
                <Textarea
                  id="company-payslip-footer-note"
                  rows={3}
                  maxLength={MAX_FOOTER_NOTE_LENGTH}
                  value={form.payslipFooterNote}
                  onChange={(event) => {
                    clearFieldError('payslipFooterNote');
                    setForm((prev) => ({
                      ...prev,
                      payslipFooterNote: event.target.value,
                    }));
                  }}
                  placeholder="Nhập ghi chú chân phiếu lương"
                />
                {fieldErrors.payslipFooterNote ? (
                  <p className="text-xs text-red-600">{fieldErrors.payslipFooterNote}</p>
                ) : null}
              </div>
            </div>
          </SettingsCard>
        </fieldset>
      </form>
    </div>
  );
}

export { HolidaysSettingsSection } from './holidays-settings';
export { LeaveTypesSettingsSection } from './leave-types-settings';
