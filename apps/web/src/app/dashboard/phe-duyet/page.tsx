"use client";

import { Suspense, useState } from "react";
import { ClipboardCheck, FilePenLine } from "lucide-react";
import { PageHeader } from "@/components/shared/page-header";
import { EmptyState } from "@/components/shared/empty-state";
import { Button } from "@/components/ui/button";
import { useAuthStore } from "@/stores/auth-store";
import { UnifiedApprovalsView } from "@/features/approvals/unified-approvals-view";

function ApprovalCenterPageContent() {
  const [createOpen, setCreateOpen] = useState(false);
  const hasPermission = useAuthStore((state) => state.hasPermission);

  const canReadLeave = hasPermission("leave:read");
  const canCreateLeave = hasPermission("leave:create");
  const canApproveLeave = hasPermission("leave:approve");
  const canReadAttendance = hasPermission("attendance:read");
  const canCreateAttendance = hasPermission("attendance:create");
  const canReviewAttendance = hasPermission("attendance:review");
  const canUpdateAttendance = hasPermission("attendance:update");

  const canAccessPage =
    canReadLeave ||
    canCreateLeave ||
    canApproveLeave ||
    canReadAttendance ||
    canCreateAttendance ||
    canReviewAttendance ||
    canUpdateAttendance;

  if (!canAccessPage) {
    return (
      <div className="space-y-6">
        <PageHeader title="Phiếu duyệt" />
        <EmptyState
          icon={ClipboardCheck}
          title="Bạn chưa được cấp quyền xem phiếu"
          className="border border-border bg-card"
        />
      </div>
    );
  }

  return (
    <div className="flex min-h-0 flex-col gap-4 lg:h-full">
      <PageHeader
        title="Phiếu duyệt"
        action={
          canCreateAttendance || canCreateLeave ? (
            <Button
              type="button"
              className="min-h-11"
              onClick={() => setCreateOpen(true)}
            >
              <FilePenLine /> Xin duyệt công
            </Button>
          ) : undefined
        }
      />

      <UnifiedApprovalsView
        createOpen={createOpen}
        onCreateOpenChange={setCreateOpen}
      />
    </div>
  );
}

export default function ApprovalCenterPage() {
  return (
    <Suspense
      fallback={
        <div className="flex min-h-48 items-center justify-center text-sm text-ink-muted">
          Đang tải phiếu duyệt…
        </div>
      }
    >
      <ApprovalCenterPageContent />
    </Suspense>
  );
}
