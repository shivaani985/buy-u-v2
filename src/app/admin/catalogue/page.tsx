import type { Metadata } from "next";
import { AdminPlatformPortalClient } from "@/components/admin/AdminPlatformPortalClient";
import { AdminAccessDenied } from "@/components/admin/ui/AdminAccessDenied";
import { AdminPageHeader } from "@/components/admin/ui/AdminPrimitives";
import {
  loadAdminPortalModuleProps,
  requireActiveAdminSession,
} from "@/lib/admin/route-data";

export const metadata: Metadata = {
  title: "Categories & Collection Areas — Admin Console",
  description: "Manage marketplace categories and campus collection areas.",
};

export const dynamic = "force-dynamic";

export default async function AdminCataloguePage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | undefined>>;
}) {
  const auth = await requireActiveAdminSession();
  if (!auth.authorized) return <AdminAccessDenied />;

  const sp = await searchParams;
  const props = await loadAdminPortalModuleProps("catalogue", sp);

  return (
    <div className="space-y-6">
      <AdminPageHeader
        title="Categories & Collection Areas"
        subtitle="Create, edit, activate, or remove marketplace listing categories and verified campus pickup locations."
      />
      <AdminPlatformPortalClient
        {...props}
        singleSection="catalog"
        basePath="/admin/catalogue"
      />
    </div>
  );
}
