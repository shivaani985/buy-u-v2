import type { Metadata } from "next";
import { AdminFinancialExportLink } from "@/components/admin/AdminFinancialExportLink";
import { AdminFinancialsClient } from "@/components/admin/AdminFinancialsClient";
import { AdminAccessDenied } from "@/components/admin/ui/AdminAccessDenied";
import {
  AdminPageHeader,
  AdminUnavailableState,
} from "@/components/admin/ui/AdminPrimitives";
import { requireActiveAdminSession } from "@/lib/admin/route-data";
import { getAdminFinancialsData } from "@/lib/financials/admin-data";

export const metadata: Metadata = {
  title: "Refunds — Admin Console",
  description: "Execute approved refunds and inspect refund ledger status.",
};

export const dynamic = "force-dynamic";

export default async function AdminRefundsPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | undefined>>;
}) {
  const auth = await requireActiveAdminSession();
  if (!auth.authorized) return <AdminAccessDenied />;

  const [sp, financialsData] = await Promise.all([
    searchParams,
    getAdminFinancialsData(auth.session),
  ]);

  return (
    <div className="space-y-6">
      <AdminPageHeader
        title="Refunds"
        subtitle="Review approved buyer refunds, execute simulated payouts, and recover stuck refund jobs."
        actions={<AdminFinancialExportLink scope="refunds" />}
      />
      {financialsData ? (
        <AdminFinancialsClient
          data={financialsData}
          lockedTab="refunds"
          initialStatus={sp.status}
        />
      ) : (
        <AdminUnavailableState message="Refund records could not be loaded right now. Please refresh and try again." />
      )}
    </div>
  );
}
