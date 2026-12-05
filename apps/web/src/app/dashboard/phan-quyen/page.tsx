import { redirect } from "next/navigation";

export default function PhanQuyenRedirectPage() {
  redirect("/dashboard/cai-dat?section=roles");
}
