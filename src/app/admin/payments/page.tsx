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
  title: "Payments — Admin Console",
  description: "Audit ToyyibPay sandbox checkout payments and transaction references.",
};

export const dynamic = "force-dynamic";

export default async function AdminPaymentsPage() {
  const auth = await requireActiveAdminSession();
  if (!auth.authorized) return <AdminAccessDenied />;

  const financialsData = await getAdminFinancialsData(auth.session);

  return (
    <div className="space-y-6">
      <AdminPageHeader
        title="Payments"
        subtitle="Inspect verified unified checkouts, direct order payments, FPX fees, and transaction references."
        actions={<AdminFinancialExportLink scope="payments" />}
      />
      {financialsData ? (
        <AdminFinancialsClient data={financialsData} lockedTab="payments" />
      ) : (
        <AdminUnavailableState message="Payment records could not be loaded right now. Please refresh and try again." />
      )}
    </div>
  );
}
