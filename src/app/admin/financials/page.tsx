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
  title: "Financial Overview — Admin Console",
  description: "Verified collections, internal ledger reconciliation, and financial summaries.",
};

export const dynamic = "force-dynamic";

export default async function AdminFinancialsPage() {
  const auth = await requireActiveAdminSession();
  if (!auth.authorized) return <AdminAccessDenied />;

  const financialsData = await getAdminFinancialsData(auth.session);

  return (
    <div className="space-y-6">
      <AdminPageHeader
        title="Financial Overview"
        subtitle="Cumulative all-time collections, 2% platform commission, and refunds alongside current seller liability balances and ledger reconciliation."
        actions={
          <>
            <span className="inline-flex items-center rounded-xl border border-[#E2E0EB] bg-white px-3 py-2 text-[12px] font-semibold text-[#4A4656]">
              All-Time Ledger
            </span>
            <AdminFinancialExportLink scope="overview" />
          </>
        }
      />
      {financialsData ? (
        <AdminFinancialsClient data={financialsData} lockedTab="overview" />
      ) : (
        <AdminUnavailableState message="Financial records could not be loaded right now. Please refresh and try again." />
      )}
    </div>
  );
}
