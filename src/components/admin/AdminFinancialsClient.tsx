"use client";

import { useEffect, useState, useTransition } from "react";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import {
  AlertCircle,
  CheckCircle2,
  Coins,
  CreditCard,
  Download,
  Loader2,
  RefreshCw,
  ShieldCheck,
  TrendingUp,
  Wallet,
} from "lucide-react";
import {
  adminExecuteRefundAction,
  adminRunSafeRecoveryAction,
} from "@/app/financials/actions";
import { AdminConfirmDialog } from "@/components/admin/AdminConfirmDialog";
import { buildFinancialExportHref } from "@/components/admin/AdminFinancialExportLink";
import { AdminPaginationBar } from "@/components/admin/AdminPaginationBar";
import { AdminCard, AdminMetricCard } from "@/components/admin/ui/AdminPrimitives";
import type { AdminFinancialDashboardData, ConfirmedAdminRefund } from "@/lib/financials/admin-data";
import { formatMytDateTime } from "@/lib/financials/policy";
import { resolvePaymentDisplayAmounts } from "@/lib/financials/reconciliation";
import { formatCurrencySen } from "@/lib/format";

interface AdminFinancialsClientProps {
  data: AdminFinancialDashboardData;
  initialTab?: TabKey;
  lockedTab?: TabKey;
  initialStatus?: string;
}

type TabKey = "overview" | "refunds" | "payments" | "withdrawals";

const VALID_REFUND_FILTERS = new Set([
  "all",
  "pending_execution",
  "processing",
  "succeeded",
  "failed",
  "reconciliation_required",
]);

const VALID_WITHDRAWAL_FILTERS = new Set([
  "all",
  "paid",
  "processing",
  "failed",
  "reconciliation_required",
]);

export function AdminFinancialsClient({
  data,
  initialTab = "overview",
  lockedTab,
  initialStatus,
}: AdminFinancialsClientProps) {
  const router = useRouter();
  const pathname = usePathname();
  const searchParams = useSearchParams();
  const [tab, setTab] = useState<TabKey>(lockedTab ?? initialTab);
  const [busyKey, setBusyKey] = useState<string | null>(null);
  const [isRefreshing, startRefresh] = useTransition();
  const busy = busyKey !== null || isRefreshing;
  const [confirmedRefunds, setConfirmedRefunds] = useState<Record<string, ConfirmedAdminRefund>>({});
  const [feedback, setFeedback] = useState<{
    type: "success" | "error";
    text: string;
  } | null>(null);
  const normalizedInitStatus = (initialStatus ?? searchParams.get("status") ?? "all").trim().toLowerCase();
  const [payQuery, setPayQuery] = useState(() => searchParams.get("q") ?? "");
  const [payStatus, setPayStatus] = useState(() =>
    lockedTab === "payments" && normalizedInitStatus ? normalizedInitStatus : "all"
  );
  const [payPage, setPayPage] = useState(1);
  const [refStatus, setRefStatus] = useState(
    VALID_REFUND_FILTERS.has(normalizedInitStatus) ? normalizedInitStatus : "all"
  );
  const [refPage, setRefPage] = useState(1);
  const [wdrStatus, setWdrStatus] = useState(
    VALID_WITHDRAWAL_FILTERS.has(normalizedInitStatus) ? normalizedInitStatus : "all"
  );
  const [wdrPage, setWdrPage] = useState(1);

  // Keep URL query params synced with active filter/search so page-header Export CSV matches exactly
  useEffect(() => {
    if (!lockedTab || lockedTab === "overview") return;
    const activeStatus =
      lockedTab === "payments"
        ? payStatus
        : lockedTab === "refunds"
          ? refStatus
          : wdrStatus;
    const activeQ = lockedTab === "payments" ? payQuery.trim() : "";
    const currentStatus = (searchParams.get("status") ?? "all").trim().toLowerCase() || "all";
    const currentQ = (searchParams.get("q") ?? "").trim();
    if (activeStatus === currentStatus && activeQ === currentQ) return;

    const next = new URLSearchParams(searchParams.toString());
    if (activeStatus && activeStatus !== "all") next.set("status", activeStatus);
    else next.delete("status");
    if (activeQ) next.set("q", activeQ);
    else next.delete("q");
    const qs = next.toString();
    router.replace(qs ? `${pathname}?${qs}` : pathname, { scroll: false });
  }, [lockedTab, payStatus, payQuery, refStatus, wdrStatus, pathname, router, searchParams]);
  const [pendingAction, setPendingAction] = useState<{
    title: string;
    description: string;
    confirmLabel: string;
    tone: "danger" | "primary";
    run: () => Promise<void>;
  } | null>(null);

  const { overview, refunds, withdrawals } = data;
  const payments = data.payments ?? data.checkouts.map((cs) => {
    const resolved = resolvePaymentDisplayAmounts({
      source: "unified_checkout",
      checkoutTotalSen: cs.total_paid_sen,
      status: cs.status,
      paymentStatus: cs.payment_status,
      paidAt: cs.paid_at,
    });
    return {
      id: `cs:${cs.id}`,
      source: "unified_checkout" as const,
      referenceCode: cs.checkout_code,
      subtotalSen: cs.combined_subtotal_sen,
      fpxFeeSen: cs.fpx_fee_sen,
      checkoutTotalSen: resolved.checkoutTotalSen,
      amountPaidSen: resolved.amountPaidSen,
      verificationState: resolved.verificationState,
      totalPaidSen: resolved.checkoutTotalSen,
      status: cs.status,
      paymentStatus: cs.payment_status,
      transactionRef: cs.transaction_ref,
      timestamp: cs.paid_at ?? "",
    };
  });

  const PAGE_SIZE = 20;
  const filteredPayments = payments.filter((p) => {
    if (payStatus !== "all" && p.status.toLowerCase() !== payStatus) return false;
    const q = payQuery.trim().toLowerCase();
    if (!q) return true;
    return (
      p.referenceCode.toLowerCase().includes(q) ||
      (p.transactionRef ?? "").toLowerCase().includes(q) ||
      p.source.toLowerCase().includes(q)
    );
  });
  const payTotalPages = Math.max(1, Math.ceil(filteredPayments.length / PAGE_SIZE));
  const safePayPage = Math.min(payPage, payTotalPages);
  const pagedPayments = filteredPayments.slice((safePayPage - 1) * PAGE_SIZE, safePayPage * PAGE_SIZE);

  const filteredRefunds = refunds.filter((r) =>
    refStatus === "all" ? true : r.status.toLowerCase() === refStatus
  );
  const refTotalPages = Math.max(1, Math.ceil(filteredRefunds.length / PAGE_SIZE));
  const safeRefPage = Math.min(refPage, refTotalPages);
  const pagedRefunds = filteredRefunds.slice((safeRefPage - 1) * PAGE_SIZE, safeRefPage * PAGE_SIZE);

  const filteredWithdrawals = withdrawals.filter((w) =>
    wdrStatus === "all" ? true : w.status.toLowerCase() === wdrStatus
  );
  const wdrTotalPages = Math.max(1, Math.ceil(filteredWithdrawals.length / PAGE_SIZE));
  const safeWdrPage = Math.min(wdrPage, wdrTotalPages);
  const pagedWithdrawals = filteredWithdrawals.slice((safeWdrPage - 1) * PAGE_SIZE, safeWdrPage * PAGE_SIZE);

  async function runAction(
    key: string,
    fn: () => Promise<{ ok: boolean; message: string }>,
    refreshOnError = false
  ) {
    if (busy) return;
    setBusyKey(key);
    setFeedback(null);
    try {
      const res = await fn();
      setFeedback({ type: res.ok ? "success" : "error", text: res.message });
      if (res.ok || refreshOnError) startRefresh(() => router.refresh());
    } finally {
      setBusyKey(null);
    }
  }

  async function executeRefund(id: string) {
    await runAction(`exec:${id}`, async () => {
      const result = await adminExecuteRefundAction(id);
      const refund = result.refund;
      if (refund) setConfirmedRefunds((current) => ({ ...current, [id]: refund }));
      return result;
    }, true);
  }

  return (
    <div className="space-y-5">
      {data.error ? (
        <div
          role="alert"
          className="flex items-center gap-2 rounded-xl border border-[#F9C6C2] bg-[#FEF2F2] px-4 py-3 text-xs font-bold text-[#B42318]"
        >
          <AlertCircle className="h-4 w-4 shrink-0" aria-hidden="true" />
          <span>{data.error}</span>
        </div>
      ) : null}

      {/* Navigation tabs + Sanitized CSV Export */}
      {!lockedTab ? (
        <div className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-[#E6E3EE] bg-white p-3.5">
          <div role="tablist" className="flex flex-wrap gap-1.5">
            {[
              { key: "overview" as const, label: "Overview & Reconciliation" },
              { key: "refunds" as const, label: `Refunds (${refunds.length})` },
              { key: "payments" as const, label: `Payments (${payments.length})` },
              { key: "withdrawals" as const, label: `Withdrawals (${withdrawals.length})` },
            ].map((t) => (
              <button
                key={t.key}
                type="button"
                role="tab"
                aria-selected={tab === t.key}
                onClick={() => setTab(t.key)}
                className={`rounded-xl px-3.5 py-1.5 text-xs font-bold transition ${
                  tab === t.key
                    ? "bg-[#4E2A84] text-white"
                    : "border border-[#E6E3EE] bg-[#FAF9FC] text-[#4A4656] hover:border-[#4E2A84]"
                }`}
              >
                {t.label}
              </button>
            ))}
          </div>

          <a
            href={buildFinancialExportHref({
              scope: tab,
              status:
                tab === "payments"
                  ? payStatus
                  : tab === "refunds"
                    ? refStatus
                    : tab === "withdrawals"
                      ? wdrStatus
                      : null,
              q: tab === "payments" ? payQuery : null,
            })}
            className="inline-flex items-center gap-1.5 rounded-xl border border-[#4E2A84] bg-white px-3.5 py-1.5 text-xs font-bold text-[#4E2A84] hover:bg-[#F3EEFA]"
          >
            <Download className="h-3.5 w-3.5" />
            <span>Export CSV</span>
          </a>
        </div>
      ) : null}

      {feedback ? (
        <p
          role={feedback.type === "success" ? "status" : "alert"}
          className={`flex items-center gap-1.5 rounded-xl border px-4 py-3 text-xs font-semibold ${
            feedback.type === "success"
              ? "border-[#B8E3E4] bg-[#F2FAFA] text-[#006A6D]"
              : "border-[#F9C6C2] bg-[#FEF2F2] text-[#B42318]"
          }`}
        >
          {feedback.type === "success" ? (
            <CheckCircle2 className="h-4 w-4 shrink-0" />
          ) : (
            <AlertCircle className="h-4 w-4 shrink-0" />
          )}
          <span>{feedback.text}</span>
        </p>
      ) : null}

      {/* TAB 1: Overview & Internal Reconciliation (Concept A) */}
      {tab === "overview" ? (() => {
        const sellerPoolSen =
          overview.pendingSettlementSen +
          overview.protectionReserveSen +
          overview.frozenEarningsSen +
          overview.availableSellerLiabilitiesSen +
          overview.reservedWithdrawalsSen +
          overview.successfullyPaidOutSen;
        const baseCol = Math.max(1, overview.totalVerifiedCollectionsSen);
        const fpxPct = Math.round((overview.fpxFeesCollectedSen / baseCol) * 100);
        const refundPct = Math.round((overview.executedRefundsSen / baseCol) * 100);
        const bucketTotal = Math.max(1, sellerPoolSen);
        const buckets = [
          { label: "Pending Settlement", sen: overview.pendingSettlementSen, color: "#4E2A84" },
          { label: "Available Liabilities", sen: overview.availableSellerLiabilitiesSen, color: "#00A3A6" },
          { label: "Buyer Protection Reserve", sen: overview.protectionReserveSen, color: "#1D70B8" },
          { label: "Frozen Seller Earnings", sen: overview.frozenEarningsSen, color: "#D97706" },
          { label: "Paid Out (Simulated)", sen: overview.successfullyPaidOutSen, color: "#059669" },
          { label: "Reserved Withdrawals", sen: overview.reservedWithdrawalsSen, color: "#9CA3AF" },
        ];
        const passCount = overview.checks.filter((c) => c.status === "PASS").length;
        const allPass = passCount === overview.checks.length;

        return (
          <div className="space-y-5">
            {/* Row 1 — 4 Grouped Hero KPI Cards */}
            <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 xl:grid-cols-4">
              <AdminMetricCard
                label="Verified Collections"
                value={formatCurrencySen(overview.totalVerifiedCollectionsSen)}
                meta={`${formatCurrencySen(overview.grossProductSalesSen)} gross · ${formatCurrencySen(overview.fpxFeesCollectedSen)} FPX fees`}
                icon={<CreditCard className="h-5 w-5" aria-hidden="true" />}
                tone="purple"
              />
              <AdminMetricCard
                label="Net Product Sales"
                value={formatCurrencySen(overview.netProductSalesSen)}
                meta={`${formatCurrencySen(overview.executedRefundsSen)} executed refunds deducted`}
                icon={<TrendingUp className="h-5 w-5" aria-hidden="true" />}
                tone="teal"
              />
              <AdminMetricCard
                label="Net Commission (2%)"
                value={formatCurrencySen(overview.netPlatformCommissionSen)}
                meta="Platform revenue · Excludes FPX fees"
                icon={<Coins className="h-5 w-5" aria-hidden="true" />}
                tone="blue"
              />
              <AdminMetricCard
                label="Seller Earnings Pool"
                value={formatCurrencySen(sellerPoolSen)}
                meta={`${formatCurrencySen(overview.availableSellerLiabilitiesSen)} available · ${formatCurrencySen(overview.successfullyPaidOutSen)} paid out`}
                icon={<Wallet className="h-5 w-5" aria-hidden="true" />}
                tone="amber"
              />
            </div>

            {/* Row 2 — 60 / 40 Visual Breakdowns */}
            <div className="grid grid-cols-1 gap-5 lg:grid-cols-12">
              <AdminCard
                title="Collections & Deduction Flow"
                subtitle="How verified collections split across FPX fees, refunds, 2% commission, and seller earnings"
                className="lg:col-span-7"
              >
                <div className="space-y-3.5 text-[13px]">
                  <div className="space-y-1.5">
                    <div className="flex items-baseline justify-between gap-2">
                      <span className="font-semibold text-[#14121A]">
                        Verified Collections (Gross Sales + FPX)
                      </span>
                      <span className="tabular-nums font-bold text-[#14121A]">
                        {formatCurrencySen(overview.totalVerifiedCollectionsSen)}
                      </span>
                    </div>
                    <div className="h-2.5 w-full overflow-hidden rounded-full bg-[#F0EEF3]">
                      <div
                        className="h-full rounded-full bg-[#4E2A84]"
                        style={{ width: overview.totalVerifiedCollectionsSen > 0 ? "100%" : "0%" }}
                      />
                    </div>
                  </div>

                  <div className="space-y-1.5">
                    <div className="flex items-baseline justify-between gap-2 text-[#4A4656]">
                      <span>Less: ToyyibPay FPX Fees (Not Profit)</span>
                      <span className="tabular-nums font-semibold">
                        &minus; {formatCurrencySen(overview.fpxFeesCollectedSen)}
                      </span>
                    </div>
                    <div className="h-2 w-full overflow-hidden rounded-full bg-[#F0EEF3]">
                      <div
                        className="h-full rounded-full bg-[#9CA3AF]"
                        style={{
                          width: overview.fpxFeesCollectedSen > 0 ? `${Math.max(4, fpxPct)}%` : "0%",
                        }}
                      />
                    </div>
                  </div>

                  <div className="space-y-1.5">
                    <div className="flex items-baseline justify-between gap-2 text-[#4A4656]">
                      <span>Less: Executed Refunds (Simulated)</span>
                      <span className="tabular-nums font-semibold text-[#B42318]">
                        &minus; {formatCurrencySen(overview.executedRefundsSen)}
                      </span>
                    </div>
                    <div className="h-2 w-full overflow-hidden rounded-full bg-[#F0EEF3]">
                      <div
                        className="h-full rounded-full bg-[#DC2626]"
                        style={{
                          width: overview.executedRefundsSen > 0 ? `${Math.max(4, refundPct)}%` : "0%",
                        }}
                      />
                    </div>
                  </div>

                  <div className="rounded-xl border border-[#E6DFF5] bg-[#F5F1FB] p-3.5">
                    <div className="flex items-center justify-between font-bold text-[#381C63]">
                      <span>Net Product Sales</span>
                      <span className="tabular-nums text-[14px]">
                        {formatCurrencySen(overview.netProductSalesSen)}
                      </span>
                    </div>
                    <div className="mt-2 flex flex-wrap items-center justify-between gap-2 text-[12px] text-[#4A4656]">
                      <span>
                        Seller Earnings:{" "}
                        <strong className="tabular-nums text-[#14121A]">
                          {formatCurrencySen(sellerPoolSen)}
                        </strong>
                      </span>
                      <span>
                        Platform Commission (2%):{" "}
                        <strong className="tabular-nums text-[#4E2A84]">
                          {formatCurrencySen(overview.netPlatformCommissionSen)}
                        </strong>
                      </span>
                    </div>
                  </div>
                </div>
              </AdminCard>

              <AdminCard
                title="Seller Balance Buckets"
                subtitle={`All 6 balance buckets sum to ${formatCurrencySen(sellerPoolSen)}`}
                className="lg:col-span-5"
              >
                <div className="mb-4 flex h-3 w-full overflow-hidden rounded-full bg-[#F0EEF3]">
                  {sellerPoolSen > 0
                    ? buckets
                        .filter((b) => b.sen > 0)
                        .map((b) => (
                          <div
                            key={b.label}
                            style={{
                              width: `${Math.max(1.5, (b.sen / bucketTotal) * 100)}%`,
                              backgroundColor: b.color,
                            }}
                            title={`${b.label}: ${formatCurrencySen(b.sen)}`}
                          />
                        ))
                    : null}
                </div>

                <dl className="divide-y divide-[#F0EEF3] text-[12.5px]">
                  {buckets.map((b) => (
                    <div key={b.label} className="flex items-center justify-between py-2 first:pt-0 last:pb-0">
                      <dt className="flex items-center gap-2 font-medium text-[#4A4656]">
                        <span
                          className="h-2.5 w-2.5 shrink-0 rounded-full"
                          style={{ backgroundColor: b.color }}
                          aria-hidden="true"
                        />
                        <span>{b.label}</span>
                      </dt>
                      <dd
                        className={`tabular-nums font-bold ${
                          b.sen > 0 ? "text-[#14121A]" : "text-[#6B6779]"
                        }`}
                      >
                        {formatCurrencySen(b.sen)}
                      </dd>
                    </div>
                  ))}
                </dl>
              </AdminCard>
            </div>

            {/* Row 3 — Compact Read-Only Reconciliation Checks */}
            <AdminCard
              title="Internal Financial Reconciliation (Read-Only)"
              subtitle="Verifies database ledger integrity (simulated refunds & payouts; excludes external bank statements)"
              headerIcon={<ShieldCheck className="h-4.5 w-4.5 text-[#008285]" aria-hidden="true" />}
              headerAction={
                <span
                  className={`inline-flex rounded-full px-2.5 py-0.5 text-[11.5px] font-bold ${
                    allPass
                      ? "bg-[#ECFDF3] text-[#027A48]"
                      : "bg-[#FEF2F2] text-[#B42318]"
                  }`}
                >
                  {passCount} / {overview.checks.length} PASS
                </span>
              }
            >
              <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2 text-xs">
                {overview.checks.map((c) => (
                  <div
                    key={c.id}
                    className="flex items-start justify-between gap-3 rounded-xl border border-[#ECEAF3] bg-[#FAF9FC] px-3.5 py-2.5"
                  >
                    <div className="min-w-0">
                      <p className="font-bold text-[#14121A]">{c.label}</p>
                      <p className="mt-0.5 text-[11.5px] text-[#6B6779]">{c.detail}</p>
                    </div>
                    <span
                      className={`shrink-0 rounded-full px-2.5 py-0.5 text-[10.5px] font-extrabold ${
                        c.status === "PASS"
                          ? "bg-[#ECFDF3] text-[#027A48]"
                          : "bg-[#FEF2F2] text-[#B42318]"
                      }`}
                    >
                      {c.status}
                    </span>
                  </div>
                ))}
              </div>
            </AdminCard>
          </div>
        );
      })() : null}

      {/* Refund execution */}
      {tab === "refunds" ? (
        <div className="space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <select
              aria-label="Filter refunds by status"
              value={refStatus}
              onChange={(e) => {
                setRefStatus(e.target.value);
                setRefPage(1);
              }}
              className="rounded-xl border border-[#E2DFEC] bg-white px-3 py-1.5 text-xs font-semibold text-[#14121A]"
            >
              <option value="all">All statuses ({refunds.length})</option>
              <option value="pending_execution">Pending Execution</option>
              <option value="processing">Processing</option>
              <option value="succeeded">Succeeded</option>
              <option value="failed">Failed</option>
              <option value="reconciliation_required">Reconciliation Required</option>
            </select>
          </div>
          {pagedRefunds.length === 0 ? (
            <p className="rounded-2xl border border-[#E6E3EE] bg-white p-8 text-center text-xs text-[#6B6779]">
              {refunds.length === 0
                ? "No refund execution records yet."
                : "No refunds match the selected status filter."}
            </p>
          ) : (
            pagedRefunds.map((row) => {
              const r = row.status === "succeeded" ? row : { ...row, ...confirmedRefunds[row.id] };
              const canExec = r.status === "pending_execution" || r.status === "failed";
              return (
                <div
                  key={r.id}
                  className="rounded-2xl border border-[#E6E3EE] bg-white p-4 text-xs"
                >
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="font-mono font-extrabold text-[#14121A]">
                        {r.refundCode}
                      </span>
                      <span className="font-bold text-[#4E2A84]">
                        #{r.orderCode}
                      </span>
                      <span className="capitalize text-[#6B6779]">
                        {r.refundType.replace(/_/g, " ")}
                      </span>
                    </div>
                    <span className="rounded-full bg-[#F3EEFA] px-2.5 py-0.5 text-[11px] font-bold capitalize text-[#4E2A84]">
                      {r.status.replace(/_/g, " ")}
                    </span>
                  </div>

                  <div className="mt-2.5 grid grid-cols-2 gap-2 rounded-xl bg-[#FAF9FC] p-3 sm:grid-cols-5">
                    <div>
                      <p className="text-[10.5px] text-[#6B6779]">Gross Refund</p>
                      <p className="tabular-price font-extrabold text-[#14121A]">
                        {formatCurrencySen(r.refundAmountSen)}
                      </p>
                    </div>
                    <div>
                      <p className="text-[10.5px] text-[#6B6779]">Buyer Cash Refund</p>
                      <p className="tabular-price font-bold text-[#14121A]">
                        {formatCurrencySen(r.buyerRefundSen)}
                      </p>
                    </div>
                    <div>
                      <p className="text-[10.5px] text-[#6B6779]">Subsidy Recovery</p>
                      <p className={`tabular-price font-bold ${r.subsidyRecoverySen > 0 ? "text-[#008386]" : "text-[#6B6779]"}`}>
                        {formatCurrencySen(r.subsidyRecoverySen)}
                      </p>
                    </div>
                    <div>
                      <p className="text-[10.5px] text-[#6B6779]">
                        Commission Reversal
                      </p>
                      <p className="tabular-price font-bold text-[#4E2A84]">
                        {formatCurrencySen(r.commissionReversalSen)}
                      </p>
                    </div>
                    <div>
                      <p className="text-[10.5px] text-[#6B6779]">
                        Seller Deduction
                      </p>
                      <p className="tabular-price font-bold text-[#B42318]">
                        {formatCurrencySen(r.sellerDeductionSen)}
                      </p>
                    </div>
                  </div>

                  {r.refundRef ? (
                    <p className="mt-2 font-mono text-[11px] font-bold text-[#006A6D]">
                      Simulated Refund Ref: {r.refundRef} (Completed{" "}
                      {formatMytDateTime(r.completedAt)})
                    </p>
                  ) : null}

                  <div className="mt-3 flex flex-wrap gap-2">
                    {r.status !== "succeeded" ? (
                      <>
                        {r.status === "processing" ||
                        r.status === "reconciliation_required" ? (
                          <button
                            type="button"
                            disabled={busyKey !== null}
                            onClick={() =>
                              setPendingAction({
                                title: `Run Safe Recovery Check (${r.refundCode})`,
                                description:
                                  "Checks persisted provider execution evidence and finalizes only if a definitive outcome was recorded. Never duplicates a transfer.",
                                confirmLabel: "Run Safe Recovery Check",
                                tone: "danger",
                                run: async () => {
                                  await runAction(`recr:${r.id}`, () =>
                                    adminRunSafeRecoveryAction({
                                      entityType: "refund",
                                      entityId: r.id,
                                    })
                                  );
                                },
                              })
                            }
                            className="rounded-xl border border-[#B42318] bg-white px-3 py-1.5 font-bold text-[#B42318] hover:bg-[#FEF2F2]"
                          >
                            Run Safe Recovery Check
                          </button>
                        ) : null}

                        <button
                          type="button"
                          disabled={!canExec || busy}
                          onClick={() =>
                            setPendingAction({
                              title: `Execute Simulated Refund (${r.refundCode})`,
                              description: `Execute simulated ${r.refundType.replace("_", " ")} of ${formatCurrencySen(r.refundAmountSen)} gross (${formatCurrencySen(r.buyerRefundSen)} buyer cash${r.subsidyRecoverySen > 0 ? ` + ${formatCurrencySen(r.subsidyRecoverySen)} subsidy recovery` : ""}) for order #${r.orderCode}. Commission reversal (${formatCurrencySen(r.commissionReversalSen)}) and seller deduction (${formatCurrencySen(r.sellerDeductionSen)}) will be posted upon completion.`,
                              confirmLabel: "Execute Simulated Refund",
                              tone: "primary",
                              run: async () => {
                                await executeRefund(r.id);
                              },
                            })
                          }
                          className="inline-flex items-center gap-1.5 rounded-xl bg-[#008285] px-4 py-1.5 font-bold text-white hover:bg-[#006B6E] disabled:opacity-50"
                        >
                          {busyKey === `exec:${r.id}` ? (
                            <Loader2 className="h-3.5 w-3.5 animate-spin" />
                          ) : (
                            <RefreshCw className="h-3.5 w-3.5" />
                          )}
                          <span>Execute Simulated Refund</span>
                        </button>
                      </>
                    ) : null}

                  </div>
                </div>
              );
            })
          )}
          <div className="overflow-hidden rounded-2xl border border-[#E6E3EE] bg-white">
            <AdminPaginationBar
              page={safeRefPage}
              totalPages={refTotalPages}
              totalCount={filteredRefunds.length}
              pageSize={PAGE_SIZE}
              onPageChange={setRefPage}
            />
          </div>
        </div>
      ) : null}

      {/* TAB 3: Verified Payment Transactions (Unified Checkouts + Legacy Standalone Orders) */}
      {tab === "payments" ? (
        <div className="space-y-3">
          <div className="flex flex-wrap items-center gap-2">
            <input
              type="search"
              value={payQuery}
              onChange={(e) => {
                setPayQuery(e.target.value);
                setPayPage(1);
              }}
              placeholder="Search checkout/order code or gateway ref..."
              className="w-full max-w-xs rounded-xl border border-[#E2DFEC] bg-white px-3 py-1.5 text-xs"
            />
            <select
              aria-label="Filter payments by status"
              value={payStatus}
              onChange={(e) => {
                setPayStatus(e.target.value);
                setPayPage(1);
              }}
              className="rounded-xl border border-[#E2DFEC] bg-white px-3 py-1.5 text-xs font-semibold text-[#14121A]"
            >
              <option value="all">All statuses ({payments.length})</option>
              <option value="paid">Paid</option>
              <option value="pending">Pending</option>
              <option value="expired">Expired</option>
              <option value="cancelled">Cancelled</option>
              <option value="failed">Failed</option>
              <option value="late_payment_review">Late Payment Review</option>
            </select>
          </div>
          <div className="overflow-x-auto rounded-2xl border border-[#E6E3EE] bg-white">
            <table className="w-full text-left text-xs">
              <thead className="border-b border-[#ECEAF3] bg-[#FAF9FC] text-[11px] font-bold text-[#6B6779]">
                <tr>
                  <th className="px-4 py-2.5">Checkout / Order</th>
                  <th className="px-4 py-2.5">Subtotal</th>
                  <th
                    className="px-4 py-2.5"
                    title="Intended checkout FPX fee; collected only when payment is verified."
                  >
                    FPX Fee <span className="font-normal text-[#8E899E]">(Intended)</span>
                  </th>
                  <th className="px-4 py-2.5">Checkout Total</th>
                  <th className="px-4 py-2.5">Amount Paid</th>
                  <th className="px-4 py-2.5">Status</th>
                  <th className="px-4 py-2.5">Gateway Ref</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#F1EFF6]">
                {pagedPayments.length === 0 ? (
                  <tr>
                    <td colSpan={7} className="px-4 py-8 text-center text-[#6B6779]">
                      {payments.length === 0
                        ? "No payment records found yet."
                        : "No payments match the current filter."}
                    </td>
                  </tr>
                ) : (
                  pagedPayments.map((p) => (
                    <tr key={p.id}>
                      <td className="px-4 py-3 font-mono font-bold text-[#14121A]">
                        <span>{p.referenceCode}</span>
                        {p.source === "legacy_order" ? (
                          <span className="ml-1.5 rounded-full bg-[#F3EEFA] px-1.5 py-0.5 font-sans text-[10px] font-bold text-[#4E2A84]">
                            Legacy
                          </span>
                        ) : null}
                      </td>
                      <td className="px-4 py-3">{formatCurrencySen(p.subtotalSen)}</td>
                      <td className="px-4 py-3 text-[#4A4656]">
                        {formatCurrencySen(p.fpxFeeSen)}
                      </td>
                      <td className="px-4 py-3 font-semibold text-[#14121A]">
                        {formatCurrencySen(p.checkoutTotalSen)}
                      </td>
                      <td className="px-4 py-3">
                        {p.verificationState === "verified" && p.amountPaidSen !== null ? (
                          <span className="font-bold text-[#4E2A84]">
                            {formatCurrencySen(p.amountPaidSen)}
                          </span>
                        ) : p.verificationState === "review_required" ? (
                          <span className="font-semibold text-[#B54708]">
                            Pending verification
                          </span>
                        ) : (
                          <span className="font-medium text-[#6B6779]">
                            {formatCurrencySen(0)}
                          </span>
                        )}
                      </td>
                      <td className="px-4 py-3 font-bold capitalize">
                        {p.status.replace(/_/g, " ")}
                      </td>
                      <td className="px-4 py-3 font-mono text-[11px] text-[#4A4656]">
                        {p.transactionRef || "—"}
                      </td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
            <AdminPaginationBar
              page={safePayPage}
              totalPages={payTotalPages}
              totalCount={filteredPayments.length}
              pageSize={PAGE_SIZE}
              onPageChange={setPayPage}
            />
          </div>
        </div>
      ) : null}

      {/* TAB 4: Withdrawal Monitoring (NO routine approval, NO arbitrary Mark Paid!) */}
      {tab === "withdrawals" ? (
        <div className="space-y-3">
          <div className="flex flex-wrap items-center gap-2">
            <select
              aria-label="Filter withdrawals by status"
              value={wdrStatus}
              onChange={(e) => {
                setWdrStatus(e.target.value);
                setWdrPage(1);
              }}
              className="rounded-xl border border-[#E2DFEC] bg-white px-3 py-1.5 text-xs font-semibold text-[#14121A]"
            >
              <option value="all">All statuses ({withdrawals.length})</option>
              <option value="paid">Paid</option>
              <option value="processing">Processing</option>
              <option value="failed">Failed</option>
              <option value="reconciliation_required">Reconciliation Required</option>
            </select>
          </div>
          <div className="overflow-x-auto rounded-2xl border border-[#E6E3EE] bg-white">
            <table className="w-full text-left text-xs">
              <thead className="border-b border-[#ECEAF3] bg-[#FAF9FC] text-[11px] font-bold text-[#6B6779]">
                <tr>
                  <th className="px-4 py-2.5">Reference</th>
                  <th className="px-4 py-2.5">Seller</th>
                  <th className="px-4 py-2.5">Masked Bank</th>
                  <th className="px-4 py-2.5">Amount</th>
                  <th className="px-4 py-2.5">Status</th>
                  <th className="px-4 py-2.5">Simulated Ref</th>
                  <th className="px-4 py-2.5">Exception Recovery</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#F1EFF6]">
                {pagedWithdrawals.length === 0 ? (
                  <tr>
                    <td
                      colSpan={7}
                      className="px-4 py-8 text-center text-[#6B6779]"
                    >
                      {withdrawals.length === 0
                        ? "No seller withdrawals recorded yet."
                        : "No withdrawals match the selected filter."}
                    </td>
                  </tr>
                ) : (
                  pagedWithdrawals.map((w) => (
                    <tr key={w.id}>
                      <td className="px-4 py-3 font-mono font-bold text-[#14121A]">
                        {w.withdrawalCode}
                      </td>
                      <td className="px-4 py-3 font-semibold">{w.sellerName}</td>
                      <td className="px-4 py-3 text-[#4A4656]">
                        {w.maskedBankSummary}
                      </td>
                      <td className="px-4 py-3 font-bold text-[#4E2A84]">
                        {formatCurrencySen(w.amountSen)}
                      </td>
                      <td className="px-4 py-3 font-bold capitalize">
                        {w.status.replace(/_/g, " ")}
                      </td>
                      <td className="px-4 py-3 font-mono text-[11px]">
                        {w.transferRef || "—"}
                      </td>
                      <td className="px-4 py-3">
                        {w.status === "reconciliation_required" ||
                        w.status === "processing" ? (
                          <button
                            type="button"
                            disabled={busyKey !== null}
                            onClick={() =>
                              setPendingAction({
                                title: `Run Safe Recovery Check (${w.withdrawalCode})`,
                                description:
                                  "Verifies persisted provider outcome for this withdrawal and finalizes or releases reserved allocations safely without double-paying.",
                                confirmLabel: "Run Safe Recovery Check",
                                tone: "primary",
                                run: async () => {
                                  await runAction(`relw:${w.id}`, () =>
                                    adminRunSafeRecoveryAction({
                                      entityType: "withdrawal",
                                      entityId: w.id,
                                    })
                                  );
                                },
                              })
                            }
                            className="rounded-lg border border-[#4E2A84] px-2.5 py-1 text-[11px] font-bold text-[#4E2A84] hover:bg-[#F3EEFA]"
                          >
                            Run Safe Recovery Check
                          </button>
                        ) : (
                          <span className="text-[#8B869B]">—</span>
                        )}
                      </td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
            <AdminPaginationBar
              page={safeWdrPage}
              totalPages={wdrTotalPages}
              totalCount={filteredWithdrawals.length}
              pageSize={PAGE_SIZE}
              onPageChange={setWdrPage}
            />
          </div>
        </div>
      ) : null}

      <AdminConfirmDialog
        key={pendingAction?.title ?? "closed"}
        open={pendingAction !== null}
        title={pendingAction?.title ?? ""}
        description={pendingAction?.description ?? ""}
        confirmLabel={pendingAction?.confirmLabel ?? "Confirm"}
        tone={pendingAction?.tone ?? "primary"}
        pending={busy}
        onCancel={() => setPendingAction(null)}
        onConfirm={async () => {
          const action = pendingAction;
          if (!action) return;
          await action.run();
          setPendingAction(null);
        }}
      />
    </div>
  );
}
