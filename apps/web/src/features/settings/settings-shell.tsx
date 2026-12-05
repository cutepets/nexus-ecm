"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useRouter, useSearchParams } from "next/navigation";
import {
  ArrowLeft,
  ChevronRight,
  Lock,
  RotateCcw,
  Save,
  Search,
  X,
} from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogTitle,
} from "@/components/ui/dialog";
import { cn } from "@/lib/utils";
import { useAuthStore } from "@/stores/auth-store";
import { RolePermissionsSettings } from "@/features/rbac/role-permissions-settings";
import { RewardPenaltyReasonSettings } from "@/features/reward-penalty/reward-penalty-reason-settings";
import { BranchSettings } from "./branch-settings";
import {
  SETTINGS_GROUPS,
  filterSettingsItems,
  getSettingsItemById,
  getVisibleSettingsItems,
  resolveSettingsSection,
  type SettingsSectionId,
} from "./config";
import { EmployeeStructureSettings } from "./employee-structure-settings";
import { isAdminUser } from "./permissions";
import {
  AttendanceRulesSettingsSection,
  AttendanceVerifySettingsSection,
  SchedulesSettingsSection,
  TimesheetCutoffSettingsSection,
} from "./sections-attendance";
import {
  CompanySettingsSection,
  HolidaysSettingsSection,
  LeaveTypesSettingsSection,
} from "./sections-general-hr";
import {
  AttendancePenaltiesSettingsSection,
  PayrollCutoffSettingsSection,
  PayrollParamsSettingsSection,
  SocialInsuranceSettingsSection,
} from "./sections-payroll";
import {
  AuditLogSettingsSection,
  BackupMaintenanceSection,
  IntegrationSettingsSection,
  NotificationChannelsSettingsSection,
} from "./sections-security-system";
import { PasswordPolicySettingsSection } from "./password-policy-settings";
import { SecurityAccessSettings } from "./security-access-settings";
import { SecuritySessionsSettingsSection } from "./security-sessions-settings";
import { StorageSettings } from "./storage-settings";
import {
  ReadOnlyBanner,
  type SettingsFormRegistration,
} from "./ui";

type PendingNavigation =
  | { type: "section"; sectionId: SettingsSectionId }
  | { type: "back" };

interface FormBarState {
  hasSaveBar: boolean;
  isDirty: boolean;
  isSaving: boolean;
  savedAt?: string | null;
}

export function SettingsShell() {
  const router = useRouter();
  const searchParams = useSearchParams();
  const user = useAuthStore((state) => state.user);
  const isAdmin = isAdminUser(user);
  const desktopSearchRef = useRef<HTMLInputElement>(null);

  const [searchQuery, setSearchQuery] = useState("");
  const [formState, setFormState] = useState<FormBarState | null>(null);
  const formActionsRef = useRef<{ save: () => void; reset: () => void } | null>(
    null,
  );
  const [pendingNavigation, setPendingNavigation] =
    useState<PendingNavigation | null>(null);

  const visibleItems = useMemo(() => getVisibleSettingsItems(user), [user]);
  const filteredItems = useMemo(
    () => filterSettingsItems(visibleItems, searchQuery),
    [visibleItems, searchQuery],
  );

  const rawSectionParam =
    searchParams.get("section") ?? searchParams.get("tab");
  const normalizedRawParam = rawSectionParam?.trim().toLowerCase() ?? "";
  const isLegacySoundAlias =
    normalizedRawParam === "notifications" ||
    normalizedRawParam === "notification-sound";
  const resolvedParamSection = resolveSettingsSection(rawSectionParam);

  const isParamVisible = Boolean(
    resolvedParamSection &&
      visibleItems.some((item) => item.id === resolvedParamSection),
  );

  const explicitSection: SettingsSectionId | null = isParamVisible
    ? resolvedParamSection
    : isLegacySoundAlias && visibleItems.length > 0
      ? visibleItems[0].id
      : null;

  const fallbackSection: SettingsSectionId | null =
    visibleItems[0]?.id ?? null;
  const activeSectionId: SettingsSectionId | null =
    explicitSection ?? fallbackSection;

  const activeMeta = activeSectionId
    ? getSettingsItemById(activeSectionId)
    : null;
  const activeCanRead = Boolean(activeMeta?.canRead(user));
  const activeCanUpdate = Boolean(activeMeta?.canUpdate(user));

  // Reset form bridge when active section changes
  useEffect(() => {
    setFormState(null);
    formActionsRef.current = null;
  }, [activeSectionId]);

  const registerForm = useCallback(
    (registration: SettingsFormRegistration | null) => {
      if (!registration) {
        setFormState(null);
        formActionsRef.current = null;
        return;
      }
      formActionsRef.current = {
        save: registration.save,
        reset: registration.reset,
      };
      setFormState((prev) => {
        if (
          prev &&
          prev.hasSaveBar === registration.hasSaveBar &&
          prev.isDirty === registration.isDirty &&
          prev.isSaving === registration.isSaving &&
          prev.savedAt === registration.savedAt
        ) {
          return prev;
        }
        return {
          hasSaveBar: registration.hasSaveBar,
          isDirty: registration.isDirty,
          isSaving: registration.isSaving,
          savedAt: registration.savedAt,
        };
      });
    },
    [],
  );

  const groupedFiltered = useMemo(
    () =>
      SETTINGS_GROUPS.map((group) => ({
        group,
        items: filteredItems.filter((item) => item.groupId === group.id),
      })).filter((entry) => entry.items.length > 0),
    [filteredItems],
  );

  // Shortcut "/" on PC to focus search input
  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key !== "/" || event.ctrlKey || event.metaKey || event.altKey) {
        return;
      }
      const target = event.target as HTMLElement | null;
      const tag = target?.tagName?.toLowerCase();
      if (
        tag === "input" ||
        tag === "textarea" ||
        tag === "select" ||
        target?.isContentEditable
      ) {
        return;
      }
      if (window.innerWidth >= 1024 && desktopSearchRef.current) {
        event.preventDefault();
        desktopSearchRef.current.focus();
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, []);

  const navigateToSection = useCallback(
    (sectionId: SettingsSectionId) => {
      router.replace(`/dashboard/cai-dat?section=${sectionId}`, {
        scroll: false,
      });
    },
    [router],
  );

  const navigateBackToMobileList = useCallback(() => {
    router.replace("/dashboard/cai-dat", { scroll: false });
  }, [router]);

  const executeNavigation = (action: PendingNavigation) => {
    if (action.type === "section") {
      navigateToSection(action.sectionId);
      return;
    }
    navigateBackToMobileList();
  };

  const guardAndRun = (action: PendingNavigation) => {
    if (action.type === "section" && action.sectionId === activeSectionId) {
      if (!explicitSection) navigateToSection(action.sectionId);
      return;
    }
    if (formState?.isDirty) {
      setPendingNavigation(action);
      return;
    }
    executeNavigation(action);
  };

  const handleDiscardAndContinue = () => {
    if (!pendingNavigation) return;
    formActionsRef.current?.reset();
    const nextAction = pendingNavigation;
    setPendingNavigation(null);
    executeNavigation(nextAction);
  };

  if (!activeSectionId || !activeMeta) {
    return (
      <div className="mx-auto max-w-xl rounded-card border border-border bg-card p-6 text-center shadow-card sm:p-8">
        <div className="mx-auto flex size-12 items-center justify-center rounded-2xl bg-canvas text-ink-muted">
          <Lock className="size-6" />
        </div>
        <h1 className="mt-3 text-lg font-bold text-ink">
          Không có quyền truy cập Cài đặt
        </h1>
        <p className="mt-2 text-sm text-ink-muted">
          Tài khoản hiện tại không có quyền xem mục cài đặt hệ thống nào. Nếu
          bạn muốn tùy chỉnh âm thanh thông báo cá nhân, hãy mở{" "}
          <strong className="text-ink">
            menu ô hồ sơ ở góc trên bên phải
          </strong>
          .
        </p>
      </div>
    );
  }

  const ActiveIcon = activeMeta.icon;
  const currentDirty = Boolean(formState?.isDirty);
  const currentSaving = Boolean(formState?.isSaving);
  const showSaveBar = Boolean(formState?.hasSaveBar && activeCanUpdate);
  const showReadOnlyState = !activeCanUpdate && !activeMeta.comingSoon;

  const renderSectionContent = () => {
    switch (activeSectionId) {
      case "company":
        return (
          <CompanySettingsSection
            canRead={activeCanRead}
            canUpdate={activeCanUpdate}
            registerForm={registerForm}
          />
        );
      case "holidays":
        return (
          <HolidaysSettingsSection
            canRead={activeCanRead}
            canUpdate={activeCanUpdate}
            registerForm={registerForm}
          />
        );
      case "branches":
        return <BranchSettings embedded />;
      case "departments":
        return <EmployeeStructureSettings />;
      case "leave-types":
        return (
          <LeaveTypesSettingsSection
            canRead={activeCanRead}
            canUpdate={activeCanUpdate}
            registerForm={registerForm}
          />
        );
      case "schedules":
        return <SchedulesSettingsSection canRead={activeCanRead} />;
      case "attendance-verify":
        return (
          <AttendanceVerifySettingsSection
            canRead={activeCanRead}
            canUpdate={activeCanUpdate}
            registerForm={registerForm}
          />
        );
      case "attendance-rules":
        return (
          <AttendanceRulesSettingsSection
            canRead={activeCanRead}
            canUpdate={activeCanUpdate}
            registerForm={registerForm}
          />
        );
      case "timesheet-cutoff":
        return (
          <TimesheetCutoffSettingsSection
            canRead={activeCanRead}
            canUpdate={activeCanUpdate}
            registerForm={registerForm}
          />
        );
      case "payroll-params":
        return (
          <PayrollParamsSettingsSection
            canRead={activeCanRead}
            canUpdate={activeCanUpdate}
            registerForm={registerForm}
          />
        );
      case "social-insurance":
        return (
          <SocialInsuranceSettingsSection
            canRead={activeCanRead}
            canUpdate={activeCanUpdate}
            registerForm={registerForm}
          />
        );
      case "attendance-penalties":
        return (
          <AttendancePenaltiesSettingsSection
            canRead={activeCanRead}
            canUpdate={activeCanUpdate}
            registerForm={registerForm}
          />
        );
      case "reward-penalty-reasons":
        return <RewardPenaltyReasonSettings embedded />;
      case "payroll-cutoff":
        return (
          <PayrollCutoffSettingsSection
            canRead={activeCanRead}
            canUpdate={activeCanUpdate}
            registerForm={registerForm}
          />
        );
      case "roles":
        return <RolePermissionsSettings registerForm={registerForm} />;
      case "ip-security":
        return <SecurityAccessSettings />;
      case "sessions":
        return (
          <SecuritySessionsSettingsSection
            canRead={activeCanRead}
            canUpdate={activeCanUpdate}
            registerForm={registerForm}
          />
        );
      case "password-policy":
        return (
          <PasswordPolicySettingsSection
            canRead={activeCanRead}
            canUpdate={activeCanUpdate}
            registerForm={registerForm}
          />
        );
      case "notification-channels":
        return (
          <NotificationChannelsSettingsSection
            canRead={activeCanRead}
            canUpdate={activeCanUpdate}
            registerForm={registerForm}
          />
        );
      case "integration":
        return (
          <IntegrationSettingsSection
            canRead={activeCanRead}
            canUpdate={activeCanUpdate}
            registerForm={registerForm}
          />
        );
      case "storage":
        return (
          <StorageSettings
            canRead={activeCanRead}
            canUpdate={activeCanUpdate}
            isAdmin={isAdmin}
            registerForm={registerForm}
          />
        );
      case "backup-maintenance":
        return (
          <BackupMaintenanceSection
            canRead={activeCanRead}
            canUpdate={activeCanUpdate}
            canBulkDelete={activeCanUpdate}
          />
        );
      case "audit-log":
        return <AuditLogSettingsSection canRead={activeCanRead} />;
      default:
        return null;
    }
  };

  return (
    <div className="space-y-4">
      <div className="lg:grid lg:grid-cols-[260px_minmax(0,1fr)] lg:items-start lg:gap-5">
        {/* PC Left Column (260px, sticky, independent scroll) */}
        <aside
          aria-label="Danh mục cài đặt"
          className="hidden lg:sticky lg:top-2 lg:flex lg:max-h-[calc(100dvh-7rem)] lg:flex-col lg:overflow-hidden lg:rounded-2xl lg:border lg:border-border lg:bg-card lg:shadow-card"
        >
          <div className="border-b border-border p-3">
            <div className="relative">
              <Search className="pointer-events-none absolute left-3 top-1/2 size-4 -translate-y-1/2 text-ink-subtle" />
              <input
                ref={desktopSearchRef}
                type="text"
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                placeholder="Tìm cài đặt…"
                className="h-9 w-full rounded-xl border border-border bg-canvas/60 pl-9 pr-12 text-sm text-ink outline-none transition placeholder:text-ink-subtle focus:border-accent-purple focus:bg-card focus:ring-2 focus:ring-accent-purple/20"
              />
              {searchQuery ? (
                <button
                  type="button"
                  aria-label="Xóa từ khóa"
                  onClick={() => setSearchQuery("")}
                  className="absolute right-2 top-1/2 inline-flex size-6 -translate-y-1/2 items-center justify-center rounded-md text-ink-muted hover:bg-canvas hover:text-ink"
                >
                  <X className="size-3.5" />
                </button>
              ) : (
                <kbd className="pointer-events-none absolute right-2.5 top-1/2 -translate-y-1/2 rounded border border-border bg-card px-1.5 py-0.5 text-[11px] font-medium text-ink-subtle">
                  /
                </kbd>
              )}
            </div>
          </div>

          <nav className="flex-1 space-y-4 overflow-y-auto p-3">
            {groupedFiltered.length === 0 ? (
              <div className="rounded-xl border border-dashed border-border bg-canvas/50 p-4 text-center">
                <p className="text-sm font-medium text-ink">
                  Không tìm thấy mục phù hợp
                </p>
                <p className="mt-1 text-xs text-ink-muted">
                  Thử từ khóa khác như &ldquo;bhxh&rdquo;, &ldquo;tăng ca&rdquo;,
                  &ldquo;ip&rdquo; hoặc &ldquo;drive&rdquo;.
                </p>
                <Button
                  type="button"
                  variant="secondary"
                  size="sm"
                  className="mt-3"
                  onClick={() => setSearchQuery("")}
                >
                  Xóa lọc
                </Button>
              </div>
            ) : (
              groupedFiltered.map(({ group, items }) => (
                <div key={group.id}>
                  <p className="mb-1.5 px-2.5 text-[11px] font-semibold uppercase tracking-wider text-ink-subtle">
                    {group.label}
                  </p>
                  <div className="space-y-0.5">
                    {items.map((item) => {
                      const Icon = item.icon;
                      const active = item.id === activeSectionId;
                      const dirty = active && currentDirty;
                      return (
                        <button
                          key={item.id}
                          type="button"
                          aria-current={active ? "page" : undefined}
                          onClick={() =>
                            guardAndRun({ type: "section", sectionId: item.id })
                          }
                          className={cn(
                            "relative flex w-full items-center gap-2.5 rounded-xl px-2.5 py-2 text-left text-sm font-medium transition-colors",
                            active
                              ? "bg-accent-purple/12 text-purple-900"
                              : "text-ink-muted hover:bg-canvas hover:text-ink",
                          )}
                        >
                          {active ? (
                            <span
                              aria-hidden="true"
                              className="absolute inset-y-1.5 left-0 w-1 rounded-full bg-purple-600"
                            />
                          ) : null}
                          <Icon
                            className={cn(
                              "size-4 shrink-0",
                              active ? "text-purple-700" : "text-ink-subtle",
                            )}
                          />
                          <span className="min-w-0 flex-1 truncate">
                            {item.label}
                          </span>
                          {item.comingSoon ? (
                            <span className="shrink-0 rounded-full bg-amber-100 px-1.5 py-0.5 text-[10px] font-medium text-amber-800">
                              Sắp có
                            </span>
                          ) : null}
                          {dirty ? (
                            <span
                              title="Chưa lưu thay đổi"
                              className="size-2 shrink-0 rounded-full bg-amber-500"
                            />
                          ) : null}
                        </button>
                      );
                    })}
                  </div>
                </div>
              ))
            )}
          </nav>
        </aside>

        {/* Mobile Screen 1: Master List (< 1024px when no explicit ?section=) */}
        <div
          className={cn(
            "space-y-4 lg:hidden",
            explicitSection ? "hidden" : "block",
          )}
        >
          <div className="sticky top-0 z-10 -mx-4 space-y-2.5 border-b border-border/80 bg-canvas/95 px-4 pb-3 pt-1 backdrop-blur sm:-mx-6 sm:px-6">
            <h1 className="text-xl font-bold tracking-tight text-ink">
              Cài đặt
            </h1>
            <div className="relative">
              <Search className="pointer-events-none absolute left-3 top-1/2 size-4 -translate-y-1/2 text-ink-subtle" />
              <input
                type="text"
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                placeholder="Tìm cài đặt…"
                className="h-10 w-full rounded-xl border border-border bg-card pl-9 pr-10 text-sm text-ink outline-none transition placeholder:text-ink-subtle focus:border-accent-purple focus:ring-2 focus:ring-accent-purple/20"
              />
              {searchQuery ? (
                <button
                  type="button"
                  aria-label="Xóa từ khóa"
                  onClick={() => setSearchQuery("")}
                  className="absolute right-2 top-1/2 inline-flex size-7 -translate-y-1/2 items-center justify-center rounded-lg text-ink-muted hover:bg-canvas"
                >
                  <X className="size-4" />
                </button>
              ) : null}
            </div>
          </div>

          {groupedFiltered.length === 0 ? (
            <div className="rounded-card border border-dashed border-border bg-card p-6 text-center shadow-card">
              <p className="text-sm font-semibold text-ink">
                Không có mục cài đặt phù hợp
              </p>
              <p className="mt-1 text-xs text-ink-muted">
                Thử tìm &ldquo;bhxh&rdquo;, &ldquo;phạt&rdquo;, &ldquo;tăng
                ca&rdquo; hoặc &ldquo;ip&rdquo;.
              </p>
              <Button
                type="button"
                variant="secondary"
                size="sm"
                className="mt-3"
                onClick={() => setSearchQuery("")}
              >
                Xóa lọc
              </Button>
            </div>
          ) : (
            <div className="space-y-4 pb-6">
              {groupedFiltered.map(({ group, items }) => (
                <div key={group.id} className="space-y-1.5">
                  <h2 className="px-1 text-xs font-semibold uppercase tracking-wider text-ink-subtle">
                    {group.label}
                  </h2>
                  <div className="divide-y divide-border overflow-hidden rounded-card border border-border bg-card shadow-card">
                    {items.map((item) => {
                      const Icon = item.icon;
                      const itemCanUpdate = item.canUpdate(user);
                      return (
                        <button
                          key={item.id}
                          type="button"
                          onClick={() => navigateToSection(item.id)}
                          className="flex min-h-[56px] w-full items-center gap-3 px-4 py-3 text-left transition-colors active:bg-canvas"
                        >
                          <span className="flex size-9 shrink-0 items-center justify-center rounded-xl bg-canvas text-ink">
                            <Icon className="size-4" />
                          </span>
                          <div className="min-w-0 flex-1">
                            <div className="flex flex-wrap items-center gap-1.5">
                              <span className="text-sm font-semibold text-ink">
                                {item.label}
                              </span>
                              {item.comingSoon ? (
                                <Badge tone="amber">Sắp có</Badge>
                              ) : !itemCanUpdate ? (
                                <Badge tone="neutral">Chỉ đọc</Badge>
                              ) : null}
                            </div>
                            <p className="mt-0.5 line-clamp-1 text-xs text-ink-muted">
                              {item.description}
                            </p>
                          </div>
                          <ChevronRight className="size-4 shrink-0 text-ink-subtle" />
                        </button>
                      );
                    })}
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>

        {/* Right Column (PC always visible) / Mobile Screen 2 (visible when explicitSection) */}
        <div
          className={cn(
            "min-w-0",
            explicitSection ? "block" : "hidden lg:block",
          )}
        >
          <div
            className={cn(
              "space-y-4",
              activeMeta.wideLayout ? "max-w-full" : "max-w-4xl",
              showSaveBar ? "pb-24 lg:pb-6" : "pb-6",
            )}
          >
            {/* Mobile Sticky Detail Header */}
            <div className="sticky top-0 z-10 -mx-4 border-b border-border bg-card/95 px-4 py-3 backdrop-blur sm:-mx-6 sm:px-6 lg:hidden">
              <div className="flex items-center gap-2">
                <Button
                  type="button"
                  variant="ghost"
                  size="sm"
                  className="-ml-2 px-2"
                  onClick={() => guardAndRun({ type: "back" })}
                >
                  <ArrowLeft /> Quay lại
                </Button>
                <div className="min-w-0 flex-1">
                  <div className="flex flex-wrap items-center gap-1.5">
                    <h1 className="truncate text-base font-bold text-ink">
                      {activeMeta.label}
                    </h1>
                    {activeMeta.comingSoon ? (
                      <Badge tone="amber">Sắp có</Badge>
                    ) : null}
                    {showReadOnlyState ? (
                      <Badge tone="neutral">Chỉ đọc</Badge>
                    ) : null}
                  </div>
                </div>
              </div>
              <p className="mt-1 text-xs text-ink-muted">
                {activeMeta.description}
              </p>
            </div>

            {/* PC Section Header */}
            <header className="hidden rounded-card border border-border bg-card p-5 shadow-card lg:block">
              <div className="flex items-start gap-3.5">
                <span className="flex size-10 shrink-0 items-center justify-center rounded-xl bg-accent-purple/15 text-purple-700">
                  <ActiveIcon className="size-5" />
                </span>
                <div className="min-w-0 flex-1">
                  <div className="flex flex-wrap items-center gap-2">
                    <h1 className="text-xl font-bold tracking-tight text-ink">
                      {activeMeta.label}
                    </h1>
                    {activeMeta.comingSoon ? (
                      <Badge tone="amber">Sắp có</Badge>
                    ) : null}
                    {showReadOnlyState ? (
                      <Badge tone="neutral">Chỉ đọc</Badge>
                    ) : null}
                  </div>
                  <p className="mt-1 text-sm text-ink-muted">
                    {activeMeta.description}
                  </p>
                </div>
              </div>
            </header>

            {/* Legacy ?section=notifications / notification-sound info notice */}
            {isLegacySoundAlias ? (
              <div className="rounded-xl border border-cyan-200 bg-accent-cyan/15 px-3.5 py-2.5 text-xs text-cyan-950 sm:text-sm">
                Cài đặt <strong>Âm thanh thông báo cá nhân</strong> đã được
                chuyển sang <strong>menu ô hồ sơ góc trên bên phải</strong> để
                mọi tài khoản tự tùy chỉnh theo thiết bị.
              </div>
            ) : null}

            {/* Standard Read-Only Banner */}
            {showReadOnlyState ? <ReadOnlyBanner /> : null}

            {/* Active Section Content */}
            <div key={activeSectionId}>{renderSectionContent()}</div>

            {/* PC Sticky Bottom Save Bar */}
            {showSaveBar ? (
              <div className="sticky bottom-0 z-20 hidden items-center justify-between gap-3 rounded-2xl border border-border bg-card/95 px-4 py-3 shadow-card-hover backdrop-blur lg:flex">
                <div className="flex items-center gap-2 text-sm">
                  {currentDirty ? (
                    <>
                      <span className="size-2.5 rounded-full bg-amber-500" />
                      <span className="font-medium text-amber-800">
                        Chưa lưu thay đổi
                      </span>
                    </>
                  ) : formState?.savedAt ? (
                    <>
                      <span className="size-2.5 rounded-full bg-emerald-500" />
                      <span className="text-ink-muted">
                        Đã lưu lúc {formState.savedAt}
                      </span>
                    </>
                  ) : (
                    <span className="text-ink-subtle">
                      Chưa có thay đổi mới
                    </span>
                  )}
                </div>
                <div className="flex items-center gap-2">
                  {currentDirty ? (
                    <Button
                      type="button"
                      variant="secondary"
                      size="sm"
                      disabled={currentSaving}
                      onClick={() => formActionsRef.current?.reset()}
                    >
                      <RotateCcw /> Đặt lại
                    </Button>
                  ) : null}
                  <Button
                    type="button"
                    size="sm"
                    disabled={!currentDirty || currentSaving}
                    onClick={() => formActionsRef.current?.save()}
                  >
                    <Save /> {currentSaving ? "Đang lưu…" : "Lưu"}
                  </Button>
                </div>
              </div>
            ) : null}
          </div>

          {/* Mobile Fixed Bottom Save Bar */}
          {showSaveBar ? (
            <div className="fixed inset-x-0 bottom-0 z-30 border-t border-border bg-card/95 px-4 py-3 pb-[calc(0.75rem+env(safe-area-inset-bottom))] backdrop-blur lg:hidden">
              <div className="mx-auto flex max-w-4xl items-center gap-2.5">
                {currentDirty ? (
                  <Button
                    type="button"
                    variant="secondary"
                    className="min-h-11 flex-1"
                    disabled={currentSaving}
                    onClick={() => formActionsRef.current?.reset()}
                  >
                    <RotateCcw /> Đặt lại
                  </Button>
                ) : null}
                <Button
                  type="button"
                  className="min-h-11 flex-1"
                  disabled={!currentDirty || currentSaving}
                  onClick={() => formActionsRef.current?.save()}
                >
                  <Save /> {currentSaving ? "Đang lưu…" : "Lưu"}
                </Button>
              </div>
            </div>
          ) : null}
        </div>
      </div>

      {/* Unsaved Changes Confirmation Dialog */}
      <Dialog
        open={Boolean(pendingNavigation)}
        onOpenChange={(open) => {
          if (!open) setPendingNavigation(null);
        }}
      >
        <DialogContent className="max-w-md p-5 sm:p-6">
          <DialogTitle>Chưa lưu thay đổi</DialogTitle>
          <DialogDescription>
            Bạn đang có chỉnh sửa chưa lưu ở mục{" "}
            <strong className="text-ink">{activeMeta.label}</strong>. Bạn muốn ở
            lại lưu hay bỏ các thay đổi này?
          </DialogDescription>
          <div className="mt-5 flex flex-wrap justify-end gap-2">
            <Button
              type="button"
              variant="secondary"
              onClick={() => setPendingNavigation(null)}
            >
              Ở lại
            </Button>
            <Button
              type="button"
              variant="danger"
              onClick={handleDiscardAndContinue}
            >
              Bỏ thay đổi
            </Button>
          </div>
        </DialogContent>
      </Dialog>
    </div>
  );
}
