"use client";

import { useEffect } from "react";
import { usePathname } from "next/navigation";
import { useCompanyBranding } from "@/features/settings/api";
import { findNavItemForPath } from "@/lib/nav";

export function BrandTitle() {
  const { data: branding } = useCompanyBranding();
  const pathname = usePathname();

  useEffect(() => {
    const companyName = branding?.companyName.trim() || "Nexus ECM";
    const section = findNavItemForPath(pathname)?.label;
    document.title = section ? `${section} - ${companyName}` : companyName;

    if (branding?.logoUrl) {
      let icon = document.querySelector<HTMLLinkElement>('link[rel="icon"]');
      if (!icon) {
        icon = document.createElement("link");
        icon.rel = "icon";
        document.head.appendChild(icon);
      }
      icon.href = branding.logoUrl;
    }
  }, [branding?.companyName, branding?.logoUrl, pathname]);

  return null;
}
