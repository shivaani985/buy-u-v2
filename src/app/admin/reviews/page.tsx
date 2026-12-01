import type { Metadata } from "next";
import { AdminPlatformPortalClient } from "@/components/admin/AdminPlatformPortalClient";
import { AdminAccessDenied } from "@/components/admin/ui/AdminAccessDenied";
import { AdminPageHeader } from "@/components/admin/ui/AdminPrimitives";
import {
  loadAdminPortalModuleProps,
  requireActiveAdminSession,
} from "@/lib/admin/route-data";

export const metadata: Metadata = {
  title: "Reviews — Admin Console",
  description: "Moderate buyer reviews, attached media, and seller responses.",
};

export const dynamic = "force-dynamic";

export default async function AdminReviewsPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | undefined>>;
}) {
  const auth = await requireActiveAdminSession();
  if (!auth.authorized) return <AdminAccessDenied />;

  const sp = await searchParams;
  const props = await loadAdminPortalModuleProps("reviews", sp);

  return (
    <div className="space-y-6">
      <AdminPageHeader
        title="Reviews"
        subtitle="Review buyer feedback, inspect uploaded photos, and hide or restore moderated reviews."
      />
      <AdminPlatformPortalClient
        {...props}
        singleSection="reviews"
        basePath="/admin/reviews"
      />
    </div>
  );
}
