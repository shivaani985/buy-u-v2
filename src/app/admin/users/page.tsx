import type { Metadata } from "next";
import { AdminPlatformPortalClient } from "@/components/admin/AdminPlatformPortalClient";
import { AdminAccessDenied } from "@/components/admin/ui/AdminAccessDenied";
import { AdminPageHeader } from "@/components/admin/ui/AdminPrimitives";
import {
  loadAdminPortalModuleProps,
  requireActiveAdminSession,
} from "@/lib/admin/route-data";

export const metadata: Metadata = {
  title: "Users & Sellers — Admin Console",
  description: "Manage campus member accounts, seller profiles, warnings, and account status.",
};

export const dynamic = "force-dynamic";

export default async function AdminUsersPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | undefined>>;
}) {
  const auth = await requireActiveAdminSession();
  if (!auth.authorized) return <AdminAccessDenied />;

  const sp = await searchParams;
  const props = await loadAdminPortalModuleProps("users", sp);

  return (
    <div className="space-y-6">
      <AdminPageHeader
        title="Users & Sellers"
        subtitle="Review registered university members, issue warnings, and manage account suspensions or restorations."
      />
      <AdminPlatformPortalClient
        {...props}
        singleSection="users"
        basePath="/admin/users"
      />
    </div>
  );
}
