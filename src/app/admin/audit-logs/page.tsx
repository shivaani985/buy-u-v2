import type { Metadata } from "next";
import { AdminPlatformPortalClient } from "@/components/admin/AdminPlatformPortalClient";
import { AdminAccessDenied } from "@/components/admin/ui/AdminAccessDenied";
import { AdminPageHeader } from "@/components/admin/ui/AdminPrimitives";
import {
  loadAdminPortalModuleProps,
  requireActiveAdminSession,
} from "@/lib/admin/route-data";

export const metadata: Metadata = {
  title: "Audit Logs — Admin Console",
  description: "Inspect the chronological record of Buy-U administrative actions.",
};

export const dynamic = "force-dynamic";

export default async function AdminAuditLogsPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | undefined>>;
}) {
  const auth = await requireActiveAdminSession();
  if (!auth.authorized) return <AdminAccessDenied />;

  const sp = await searchParams;
  const props = await loadAdminPortalModuleProps("audit-logs", sp);

  return (
    <div className="space-y-6">
      <AdminPageHeader
        title="Audit Logs"
        subtitle="Review every recorded moderation, dispute, financial, and catalogue change."
      />
      <AdminPlatformPortalClient
        {...props}
        singleSection="audit"
        basePath="/admin/audit-logs"
      />
    </div>
  );
}
