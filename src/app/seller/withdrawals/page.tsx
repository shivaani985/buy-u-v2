import type { Metadata } from "next";
import { SellerGate } from "@/components/seller/SellerGate";
import {
  SellerWithdrawalsClient,
  type SellerWithdrawalHistoryItem,
  type WithdrawalHistoryStatusFilter,
} from "@/components/seller/SellerWithdrawalsClient";
import { getSellerHubData } from "@/lib/seller/data";
import { evaluateSellerEligibility } from "@/lib/seller/validation";
import {
  createSupabaseServerClient,
  getSessionSummary,
} from "@/lib/supabase/server";

export const metadata: Metadata = {
  title: "Earnings & Withdrawals",
  description:
    "Track your buyer protection reserve, available earnings, and automated simulated withdrawals.",
};

export const dynamic = "force-dynamic";

const HISTORY_PAGE_SIZE = 25;

interface SellerWithdrawalsPageProps {
  searchParams: Promise<{ page?: string; status?: string }>;
}

function parseHistoryStatusFilter(
  raw: string | undefined
): WithdrawalHistoryStatusFilter {
  if (raw === "processing" || raw === "paid" || raw === "failed") {
    return raw;
  }
  return "all";
}

export default async function SellerWithdrawalsPage({
  searchParams,
}: SellerWithdrawalsPageProps) {
  const [params, session] = await Promise.all([
    searchParams,
    getSessionSummary(),
  ]);
  const eligibility = evaluateSellerEligibility(session);

  if (!eligibility.eligible) {
    return (
      <SellerGate eligibility={eligibility} nextPath="/seller/withdrawals" />
    );
  }

  const statusFilter = parseHistoryStatusFilter(params.status);
  const parsedPage = Number.parseInt(params.page ?? "1", 10);
  const historyPage =
    Number.isFinite(parsedPage) && parsedPage >= 1 ? parsedPage : 1;
  const rangeStart = (historyPage - 1) * HISTORY_PAGE_SIZE;
  const rangeEnd = rangeStart + HISTORY_PAGE_SIZE - 1;

  const [hub, supabase] = await Promise.all([
    getSellerHubData(session, "all"),
    createSupabaseServerClient(),
  ]);

  let bankAvailable = false;
  let activeBankSummary: string | null = null;
  let activeBankDetails: {
    bankName: string;
    accountNumberMasked: string;
    accountHolderName: string;
  } | null = null;
  let historyAvailable = false;
  let totalHistoryCount = 0;
  let withdrawals: SellerWithdrawalHistoryItem[] = [];

  if (supabase && session.profile?.id) {
    let historyQuery = supabase
      .from("payout_requests")
      .select(
        "id,withdrawal_code,amount_sen,masked_bank_summary,status,transfer_ref,failure_reason,created_at,completed_at",
        { count: "exact" }
      )
      .eq("seller_id", session.profile.id);

    if (statusFilter === "processing") {
      historyQuery = historyQuery.in("status", [
        "pending",
        "processing",
        "reconciliation_required",
      ]);
    } else if (statusFilter === "paid") {
      historyQuery = historyQuery.eq("status", "paid");
    } else if (statusFilter === "failed") {
      historyQuery = historyQuery.in("status", ["failed", "rejected"]);
    }

    const [bankRes, wdrRes] = await Promise.all([
      supabase
        .from("seller_payout_accounts")
        .select(
          "bank_name,account_holder_name,account_number_masked,validation_status,is_active"
        )
        .eq("seller_id", session.profile.id)
        .maybeSingle(),
      historyQuery
        .order("created_at", { ascending: false })
        .order("id", { ascending: false })
        .range(rangeStart, rangeEnd),
    ]);

    if (!bankRes.error) {
      bankAvailable = true;
      const b = bankRes.data as {
        bank_name: string;
        account_holder_name: string;
        account_number_masked: string | null;
        validation_status: string | null;
        is_active: boolean | null;
      } | null;
      if (b && b.is_active === true && b.validation_status === "validated") {
        const masked = b.account_number_masked || "****";
        activeBankSummary = `${b.bank_name} · ${masked} (${b.account_holder_name})`;
        activeBankDetails = {
          bankName: b.bank_name,
          accountNumberMasked: masked,
          accountHolderName: b.account_holder_name,
        };
      }
    }

    if (!wdrRes.error && Array.isArray(wdrRes.data)) {
      historyAvailable = true;
      totalHistoryCount =
        typeof wdrRes.count === "number" ? wdrRes.count : wdrRes.data.length;
      withdrawals = (
        wdrRes.data as Array<{
          id: string;
          withdrawal_code: string | null;
          amount_sen: number;
          masked_bank_summary: string | null;
          status: string;
          transfer_ref: string | null;
          failure_reason: string | null;
          created_at: string;
          completed_at: string | null;
        }>
      ).map((w) => ({
        id: w.id,
        withdrawalCode:
          w.withdrawal_code || `WDR-${w.id.slice(0, 6).toUpperCase()}`,
        amountSen: Number(w.amount_sen ?? 0),
        maskedBankSummary: w.masked_bank_summary || "Registered Bank Account",
        status: w.status,
        transferRef: w.transfer_ref,
        failureReason: w.failure_reason,
        createdAt: w.created_at,
        completedAt: w.completed_at,
      }));
    }
  }

  return (
    <SellerWithdrawalsClient
      financials={hub.financials}
      bankAvailable={bankAvailable}
      activeBankSummary={activeBankSummary}
      activeBankDetails={activeBankDetails}
      historyAvailable={historyAvailable}
      withdrawals={withdrawals}
      totalHistoryCount={totalHistoryCount}
      historyPage={historyPage}
      historyPageSize={HISTORY_PAGE_SIZE}
      historyStatusFilter={statusFilter}
    />
  );
}
