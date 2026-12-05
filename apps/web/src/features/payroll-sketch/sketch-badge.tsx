"use client";

import { FlaskConical } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import type { PayslipStatus } from "./mock/types";
import { PAYSLIP_STATUS_LABEL } from "./mock/calculations";

export function SketchBadge({ className }: { className?: string }) {
  return (
    <Badge tone="amber" className={className}>
      <FlaskConical className="size-3.5 shrink-0" aria-hidden="true" />
      <span>Bản phác thảo - dữ liệu mẫu</span>
    </Badge>
  );
}

export function PayslipStatusBadge({ status }: { status: PayslipStatus }) {
  const tone =
    status === "PAID"
      ? "mint"
      : status === "PENDING_CONFIRM"
        ? "purple"
        : "neutral";
  return <Badge tone={tone}>{PAYSLIP_STATUS_LABEL[status]}</Badge>;
}
