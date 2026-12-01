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
  title: "Withdrawals — Admin Console",
  description: "Audit seller earnings withdrawals and payout references.",
};

export const dynamic = "force-dynamic";

export default async function AdminWithdrawalsPage({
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
        title="Withdrawals"
        subtitle="Audit seller payout requests, completion references, and withdrawal ledger balances."
        actions={<AdminFinancialExportLink scope="withdrawals" />}
      />
      {financialsData ? (
        <AdminFinancialsClient
          data={financialsData}
          lockedTab="withdrawals"
          initialStatus={sp.status}
        />
      ) : (
        <AdminUnavailableState message="Withdrawal records could not be loaded right now. Please refresh and try again." />
      )}
    </div>
  );
}
