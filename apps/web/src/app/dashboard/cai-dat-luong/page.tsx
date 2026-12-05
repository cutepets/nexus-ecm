import { redirect } from "next/navigation";

export default function PayrollSettingsRedirectPage() {
  redirect("/dashboard/cai-dat?section=payroll-params");
}
