import type { Metadata } from "next";
import { AdminPlatformPortalClient } from "@/components/admin/AdminPlatformPortalClient";
import { AdminAccessDenied } from "@/components/admin/ui/AdminAccessDenied";
import { AdminPageHeader } from "@/components/admin/ui/AdminPrimitives";
import {
  loadAdminPortalModuleProps,
  requireActiveAdminSession,
} from "@/lib/admin/route-data";

export const metadata: Metadata = {
  title: "Reports — Admin Console",
  description: "Investigate and resolve campus community reports.",
};

export const dynamic = "force-dynamic";

export default async function AdminReportsPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | undefined>>;
}) {
  const auth = await requireActiveAdminSession();
  if (!auth.authorized) return <AdminAccessDenied />;

  const sp = await searchParams;
  const props = await loadAdminPortalModuleProps("reports", sp);

  return (
    <div className="space-y-6">
      <AdminPageHeader
        title="Reports"
        subtitle="Triage community reports for listings, members, reviews, and Free Items posts."
      />
      <AdminPlatformPortalClient
        {...props}
        singleSection="reports"
        basePath="/admin/reports"
      />
    </div>
  );
}
