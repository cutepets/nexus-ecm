"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Info, ShieldCheck } from "lucide-react";
import { toast } from "sonner";
import { Input } from "@/components/ui/input";
import {
  type PasswordPolicyResponse,
  type UpdatePasswordPolicyPayload,
  getSettingsErrorStatus,
  usePasswordPolicy,
  useUpdatePasswordPolicy,
} from "./api";
import {
  SettingsCard,
  SettingsField,
  SettingsSwitchRow,
  extractApiErrorMessage,
  formatTimeHHMM,
  type RegisterSettingsForm,
} from "./ui";

interface PasswordPolicyFormState {
  minLength: string;
  requireUppercase: boolean;
  requireLowercase: boolean;
  requireNumbers: boolean;
  requireSpecialChars: boolean;
  passwordMaxAgeDays: string;
  forceChangeOnFirstLogin: boolean;
  forceChangeOnAdminReset: boolean;
}

const DEFAULT_PASSWORD_POLICY_FORM: PasswordPolicyFormState = {
  minLength: "8",
  requireUppercase: false,
  requireLowercase: false,
  requireNumbers: false,
  requireSpecialChars: false,
  passwordMaxAgeDays: "0",
  forceChangeOnFirstLogin: false,
  forceChangeOnAdminReset: false,
};

function toPasswordPolicyForm(
  data: PasswordPolicyResponse,
): PasswordPolicyFormState {
  return {
    minLength: String(data.minLength),
    requireUppercase: data.requireUppercase,
    requireLowercase: data.requireLowercase,
    requireNumbers: data.requireNumbers,
    requireSpecialChars: data.requireSpecialChars,
    passwordMaxAgeDays: String(data.passwordMaxAgeDays),
    forceChangeOnFirstLogin: data.forceChangeOnFirstLogin,
    forceChangeOnAdminReset: data.forceChangeOnAdminReset,
  };
}

function isPasswordPolicyEqual(
  a: PasswordPolicyFormState,
  b: PasswordPolicyFormState,
): boolean {
  return (
    a.minLength === b.minLength &&
    a.requireUppercase === b.requireUppercase &&
    a.requireLowercase === b.requireLowercase &&
    a.requireNumbers === b.requireNumbers &&
    a.requireSpecialChars === b.requireSpecialChars &&
    a.passwordMaxAgeDays === b.passwordMaxAgeDays &&
    a.forceChangeOnFirstLogin === b.forceChangeOnFirstLogin &&
    a.forceChangeOnAdminReset === b.forceChangeOnAdminReset
  );
}

function validateAndParsePasswordPolicy(
  form: PasswordPolicyFormState,
):
  | { ok: true; payload: UpdatePasswordPolicyPayload }
  | { ok: false; error: string } {
  const minRaw = form.minLength.trim();
  const maxAgeRaw = form.passwordMaxAgeDays.trim();

  const minLength = Number(minRaw);
  if (
    !minRaw ||
    !Number.isInteger(minLength) ||
    minLength < 6 ||
    minLength > 64
  ) {
    return {
      ok: false,
      error: "Độ dài tối thiểu phải là số nguyên từ 6 đến 64 ký tự.",
    };
  }

  const passwordMaxAgeDays = Number(maxAgeRaw);
  if (
    !maxAgeRaw ||
    !Number.isInteger(passwordMaxAgeDays) ||
    passwordMaxAgeDays < 0 ||
    passwordMaxAgeDays > 365
  ) {
    return {
      ok: false,
      error:
        "Hạn đổi mật khẩu định kỳ phải là 0 (không hết hạn) hoặc số nguyên từ 1 đến 365 ngày.",
    };
  }

  return {
    ok: true,
    payload: {
      minLength,
      requireUppercase: form.requireUppercase,
      requireLowercase: form.requireLowercase,
      requireNumbers: form.requireNumbers,
      requireSpecialChars: form.requireSpecialChars,
      passwordMaxAgeDays,
      forceChangeOnFirstLogin: form.forceChangeOnFirstLogin,
      forceChangeOnAdminReset: form.forceChangeOnAdminReset,
    },
  };
}

export function PasswordPolicySettingsSection({
  canRead,
  canUpdate,
  registerForm,
}: {
  canRead: boolean;
  canUpdate: boolean;
  registerForm: RegisterSettingsForm;
}) {
  const policyQuery = usePasswordPolicy(canRead);
  const updatePolicy = useUpdatePasswordPolicy();

  const [form, setForm] = useState<PasswordPolicyFormState>(
    DEFAULT_PASSWORD_POLICY_FORM,
  );
  const [savedForm, setSavedForm] = useState<PasswordPolicyFormState>(
    DEFAULT_PASSWORD_POLICY_FORM,
  );
  const [validationError, setValidationError] = useState("");
  const [savedAt, setSavedAt] = useState<string | null>(null);

  useEffect(() => {
    if (!policyQuery.data) return;
    const next = toPasswordPolicyForm(policyQuery.data);
    setForm(next);
    setSavedForm(next);
    setValidationError("");
    setSavedAt(formatTimeHHMM(policyQuery.data.updatedAt));
  }, [policyQuery.data]);

  const isDirty = useMemo(
    () => !isPasswordPolicyEqual(form, savedForm),
    [form, savedForm],
  );

  const formRef = useRef(form);
  formRef.current = form;

  const handleSave = useCallback(() => {
    if (!canUpdate || policyQuery.isLoading || updatePolicy.isPending) return;
    const check = validateAndParsePasswordPolicy(formRef.current);
    if (!check.ok) {
      setValidationError(check.error);
      toast.error(check.error);
      return;
    }

    setValidationError("");
    updatePolicy.mutate(check.payload, {
      onSuccess: (updated) => {
        const next = toPasswordPolicyForm(updated);
        setForm(next);
        setSavedForm(next);
        setSavedAt(formatTimeHHMM(new Date()));
        toast.success("Đã lưu chính sách mật khẩu.");
      },
      onError: (error) => {
        const message = extractApiErrorMessage(
          error,
          "Không thể lưu chính sách mật khẩu.",
        );
        setValidationError(message);
        toast.error(message);
      },
    });
  }, [canUpdate, policyQuery.isLoading, updatePolicy]);

  const handleReset = useCallback(() => {
    setForm(savedForm);
    setValidationError("");
  }, [savedForm]);

  const isForbidden = getSettingsErrorStatus(policyQuery.error) === 403;
  const isError = policyQuery.isError && !isForbidden;

  useEffect(() => {
    registerForm({
      hasSaveBar: canUpdate && !isError && !isForbidden,
      isDirty: canUpdate && isDirty,
      isSaving: updatePolicy.isPending,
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
    isForbidden,
    registerForm,
    savedAt,
    updatePolicy.isPending,
  ]);

  const rulePreview = useMemo(() => {
    const parsedLen = Number(form.minLength.trim());
    const validLen =
      form.minLength.trim() !== "" &&
      Number.isInteger(parsedLen) &&
      parsedLen >= 6 &&
      parsedLen <= 64
        ? parsedLen
        : null;

    const extras: string[] = [];
    if (form.requireUppercase) extras.push("chữ hoa (A-Z)");
    if (form.requireLowercase) extras.push("chữ thường (a-z)");
    if (form.requireNumbers) extras.push("chữ số (0-9)");
    if (form.requireSpecialChars) extras.push("ký tự đặc biệt");

    if (!validLen) {
      return "Nhập độ dài tối thiểu hợp lệ (6–64 ký tự) để xem tóm tắt quy tắc.";
    }
    if (extras.length === 0) {
      return `Mật khẩu mới cần tối thiểu ${validLen} ký tự (chưa bật yêu cầu loại ký tự).`;
    }
    return `Mật khẩu mới cần tối thiểu ${validLen} ký tự, bao gồm: ${extras.join(", ")}.`;
  }, [
    form.minLength,
    form.requireLowercase,
    form.requireNumbers,
    form.requireSpecialChars,
    form.requireUppercase,
  ]);

  if (isForbidden || isError) {
    return (
      <div className="rounded-card border border-red-200 bg-red-50/70 p-4 text-sm text-red-700">
        Không thể tải chính sách mật khẩu. Hãy kiểm tra quyền truy cập của tài
        khoản.
      </div>
    );
  }

  const disabled = !canUpdate || policyQuery.isLoading;

  const updateField = (patch: Partial<PasswordPolicyFormState>) => {
    setValidationError("");
    setForm((prev) => ({ ...prev, ...patch }));
  };

  return (
    <form
      onSubmit={(event) => {
        event.preventDefault();
        handleSave();
      }}
      className="space-y-4"
    >
      {validationError ? (
        <div
          role="alert"
          className="rounded-xl border border-red-200 bg-red-50 px-3.5 py-2.5 text-sm text-red-700"
        >
          {validationError}
        </div>
      ) : null}

      <fieldset disabled={disabled} className="min-w-0 space-y-4">
        {/* Card 1 — Độ dài & độ phức tạp */}
        <SettingsCard
          title="Độ dài & độ phức tạp"
          subtitle="Thiết lập tiêu chuẩn bắt buộc khi tạo mới, đổi hoặc đặt lại mật khẩu tài khoản."
        >
          <div className="space-y-4">
            <SettingsField
              label="Độ dài tối thiểu"
              hint="Số nguyên từ 6 đến 64 ký tự (mặc định 8 ký tự)."
            >
              <Input
                type="number"
                min={6}
                max={64}
                step={1}
                required
                className="sm:max-w-xs"
                value={form.minLength}
                onChange={(event) =>
                  updateField({ minLength: event.target.value })
                }
              />
            </SettingsField>

            <div className="grid gap-3 sm:grid-cols-2">
              <SettingsSwitchRow
                label="Yêu cầu chữ hoa (A-Z)"
                description="Có ít nhất 1 ký tự in hoa từ A đến Z."
                checked={form.requireUppercase}
                disabled={disabled}
                onCheckedChange={(checked) =>
                  updateField({ requireUppercase: checked })
                }
              />

              <SettingsSwitchRow
                label="Yêu cầu chữ thường (a-z)"
                description="Có ít nhất 1 ký tự chữ thường từ a đến z."
                checked={form.requireLowercase}
                disabled={disabled}
                onCheckedChange={(checked) =>
                  updateField({ requireLowercase: checked })
                }
              />

              <SettingsSwitchRow
                label="Yêu cầu chữ số (0-9)"
                description="Có ít nhất 1 chữ số từ 0 đến 9."
                checked={form.requireNumbers}
                disabled={disabled}
                onCheckedChange={(checked) =>
                  updateField({ requireNumbers: checked })
                }
              />

              <SettingsSwitchRow
                label="Yêu cầu ký tự đặc biệt"
                description="Có ít nhất 1 ký tự đặc biệt như ! @ # $ % ^ & *."
                checked={form.requireSpecialChars}
                disabled={disabled}
                onCheckedChange={(checked) =>
                  updateField({ requireSpecialChars: checked })
                }
              />
            </div>

            <div className="flex items-start gap-2.5 rounded-xl border border-border/80 bg-canvas/60 px-3.5 py-2.5 text-xs text-ink-muted sm:text-sm">
              <ShieldCheck
                className="mt-0.5 size-4 shrink-0 text-emerald-600"
                aria-hidden="true"
              />
              <span>
                <strong className="text-ink">Xem trước quy tắc: </strong>
                {rulePreview}
              </span>
            </div>
          </div>
        </SettingsCard>

        {/* Card 2 — Thời hạn & bắt buộc đổi mật khẩu */}
        <SettingsCard
          title="Thời hạn & bắt buộc đổi mật khẩu"
          subtitle="Thiết lập nhắc đổi mật khẩu định kỳ và yêu cầu đổi mật khẩu khởi tạo."
        >
          <div className="space-y-4">
            <SettingsField
              label="Hạn đổi mật khẩu định kỳ (ngày)"
              hint="Đặt 0 để không hết hạn, hoặc từ 1 đến 365 ngày."
            >
              <Input
                type="number"
                min={0}
                max={365}
                step={1}
                required
                className="sm:max-w-xs"
                value={form.passwordMaxAgeDays}
                onChange={(event) =>
                  updateField({ passwordMaxAgeDays: event.target.value })
                }
              />
            </SettingsField>

            <SettingsSwitchRow
              label="Đổi mật khẩu khi đăng nhập lần đầu"
              description="Yêu cầu tài khoản mới tạo đổi mật khẩu trong lần đăng nhập đầu tiên."
              checked={form.forceChangeOnFirstLogin}
              disabled={disabled}
              onCheckedChange={(checked) =>
                updateField({ forceChangeOnFirstLogin: checked })
              }
            />

            <SettingsSwitchRow
              label="Đổi mật khẩu khi quản trị đặt lại"
              description="Yêu cầu nhân viên đổi lại mật khẩu ngay sau khi quản trị viên đặt lại."
              checked={form.forceChangeOnAdminReset}
              disabled={disabled}
              onCheckedChange={(checked) =>
                updateField({ forceChangeOnAdminReset: checked })
              }
            />

            <div className="flex items-start gap-2.5 rounded-xl border border-cyan-200 bg-accent-cyan/15 px-3.5 py-2.5 text-xs text-cyan-950 sm:text-sm">
              <Info
                className="mt-0.5 size-4 shrink-0 text-cyan-700"
                aria-hidden="true"
              />
              <span>
                Chính sách chỉ kiểm tra khi tạo, đổi hoặc đặt lại mật khẩu mới,
                không chặn tài khoản cũ đăng nhập.
              </span>
            </div>
          </div>
        </SettingsCard>
      </fieldset>
    </form>
  );
}
