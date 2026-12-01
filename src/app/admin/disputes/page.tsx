import type { Metadata } from "next";
import { AdminDisputesClient } from "@/components/admin/AdminDisputesClient";
import { AdminAccessDenied } from "@/components/admin/ui/AdminAccessDenied";
import {
  AdminPageHeader,
  AdminUnavailableState,
} from "@/components/admin/ui/AdminPrimitives";
import { requireActiveAdminSession } from "@/lib/admin/route-data";
import { getAdminDisputesData } from "@/lib/disputes/data";

export const metadata: Metadata = {
  title: "Disputes — Admin Console",
  description: "Review buyer-seller order disputes, evidence, and resolution outcomes.",
};

export const dynamic = "force-dynamic";

export default async function AdminDisputesPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | undefined>>;
}) {
  const auth = await requireActiveAdminSession();
  if (!auth.authorized) return <AdminAccessDenied />;

  const sp = await searchParams;
  const { disputes, error } = await getAdminDisputesData(auth.session);

  return (
    <div className="space-y-6">
      <AdminPageHeader
        title="Disputes"
        subtitle="Inspect submitted evidence, review buyer and seller responses, and record fair resolutions."
      />
      {error ? (
        <AdminUnavailableState message={error} />
      ) : (
        <AdminDisputesClient
          key={sp.dispute?.trim() || ""}
          disputes={disputes}
          initialDispute={sp.dispute?.trim() || undefined}
        />
      )}
    </div>
  );
}
