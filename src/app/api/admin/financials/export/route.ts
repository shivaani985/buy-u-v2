import { NextRequest, NextResponse } from "next/server";
import { getSessionSummary } from "@/lib/supabase/server";
import { getServerServiceClient } from "@/lib/supabase/service";
import { fetchAllStrict } from "@/lib/admin/pagination";
import {
  buildPaymentsCsv,
  buildRefundsCsv,
  buildSanitizedFinancialCsv,
  buildWithdrawalsCsv,
  formatCsvMytTimestamp,
  resolvePaymentDisplayAmounts,
  type PaymentCsvRow,
  type RefundCsvRow,
  type SanitizedFinancialCsvRow,
  type WithdrawalCsvRow,
} from "@/lib/financials/reconciliation";

export const dynamic = "force-dynamic";

type ExportScope = "overview" | "payments" | "refunds" | "withdrawals";

function parseScope(raw: string | null): ExportScope {
  const v = (raw ?? "").trim().toLowerCase();
  if (v === "payments" || v === "refunds" || v === "withdrawals") return v;
  return "overview";
}

function verificationLabel(
  state: "verified" | "review_required" | "unverified"
): string {
  if (state === "verified") return "Verified";
  if (state === "review_required") {
    return "Pending verification — reconciliation required";
  }
  return "Unverified (not collected)";
}

function safeSlug(raw: string): string {
  return raw.replace(/[^a-z0-9_-]/gi, "").slice(0, 32).toLowerCase();
}

function csvResponse(csv: string, filename: string) {
  return new NextResponse(csv, {
    status: 200,
    headers: {
      "Content-Type": "text/csv; charset=utf-8",
      "Content-Disposition": `attachment; filename="${filename}"`,
      "Cache-Control": "no-store",
    },
  });
}

/**
 * Admin-only sanitized financial CSV export.
 * Supports page-specific exports (`scope=overview|payments|refunds|withdrawals`)
 * with active status/search filters applied across all matching rows.
 * Never includes full bank account numbers, pickup PINs, encrypted payloads,
 * or raw gateway callbacks.
 */
export async function GET(request: NextRequest) {
  const session = await getSessionSummary();
  if (!session.isAuthenticated || !session.isActiveAdmin) {
    return NextResponse.json({ error: "Forbidden" }, { status: 403 });
  }

  const service = getServerServiceClient();
  if (!service) {
    return NextResponse.json({ error: "Service unavailable" }, { status: 503 });
  }

  const sp = request.nextUrl.searchParams;
  const scope = parseScope(sp.get("scope"));
  const statusFilter = (sp.get("status") ?? "all").trim().toLowerCase() || "all";
  const searchQuery = (sp.get("q") ?? "").trim().toLowerCase();
  const statusSuffix = statusFilter !== "all" ? `-${safeSlug(statusFilter)}` : "";

  if (scope === "payments") {
    const [csRes, payRes, ordRes] = await Promise.all([
      fetchAllStrict<{
        checkout_code: string;
        combined_subtotal_sen: number;
        fpx_fee_sen: number;
        total_paid_sen: number;
        status: string;
        payment_status: string | null;
        transaction_ref: string | null;
        paid_at: string | null;
        created_at: string;
      }>((from, to) =>
        service
          .from("checkout_sessions")
          .select(
            "checkout_code,combined_subtotal_sen,fpx_fee_sen,total_paid_sen,status,payment_status,transaction_ref,paid_at,created_at"
          )
          .order("created_at", { ascending: false })
          .order("id", { ascending: false })
          .range(from, to)
      ),
      fetchAllStrict<{
        order_id: string;
        amount_sen: number;
        status: string;
        transaction_ref: string | null;
        verified_at: string | null;
        created_at: string;
      }>((from, to) =>
        service
          .from("payments")
          .select("order_id,amount_sen,status,transaction_ref,verified_at,created_at")
          .order("created_at", { ascending: false })
          .order("id", { ascending: false })
          .range(from, to)
      ),
      fetchAllStrict<{
        id: string;
        order_code: string;
        checkout_session_id: string | null;
        subtotal_sen: number;
        fpx_fee_sen: number | null;
        paid_at: string | null;
      }>((from, to) =>
        service
          .from("orders")
          .select("id,order_code,checkout_session_id,subtotal_sen,fpx_fee_sen,paid_at")
          .order("id", { ascending: true })
          .range(from, to)
      ),
    ]);

    if (csRes.error || payRes.error || ordRes.error) {
      return NextResponse.json(
        { error: "Could not assemble payment export data." },
        { status: 503 }
      );
    }

    const standaloneOrders = new Map(
      ordRes.data.filter((o) => !o.checkout_session_id).map((o) => [o.id, o])
    );

    const items: Array<{ row: PaymentCsvRow; sortKey: string; statusLower: string; paymentStatusLower: string }> = [];

    for (const cs of csRes.data) {
      const resolved = resolvePaymentDisplayAmounts({
        source: "unified_checkout",
        checkoutTotalSen: cs.total_paid_sen,
        status: cs.status,
        paymentStatus: cs.payment_status,
        paidAt: cs.paid_at,
      });
      const ts = cs.paid_at || cs.created_at;
      items.push({
        sortKey: ts,
        statusLower: cs.status.toLowerCase(),
        paymentStatusLower: (cs.payment_status ?? "").toLowerCase(),
        row: {
          referenceCode: cs.checkout_code,
          source: "Unified Checkout",
          subtotalRm: (Math.max(0, cs.combined_subtotal_sen || 0) / 100).toFixed(2),
          intendedFpxFeeRm: (Math.max(0, cs.fpx_fee_sen || 0) / 100).toFixed(2),
          checkoutTotalRm: (resolved.checkoutTotalSen / 100).toFixed(2),
          amountPaidRm:
            resolved.amountPaidSen === null ? "" : (resolved.amountPaidSen / 100).toFixed(2),
          status: cs.status,
          verificationNote: verificationLabel(resolved.verificationState),
          gatewayRef: cs.transaction_ref || "N/A",
          timestampMyt: formatCsvMytTimestamp(ts),
        },
      });
    }

    for (const p of payRes.data) {
      const ord = standaloneOrders.get(p.order_id);
      if (!ord) continue;
      const fpxFeeSen = Math.max(0, ord.fpx_fee_sen ?? p.amount_sen - ord.subtotal_sen);
      const resolved = resolvePaymentDisplayAmounts({
        source: "legacy_order",
        checkoutTotalSen: p.amount_sen,
        status: p.status,
        paymentStatus: p.status,
        verifiedAt: p.verified_at,
        orderPaidAt: ord.paid_at,
        orderCheckoutSessionId: ord.checkout_session_id,
      });
      const ts = p.verified_at || p.created_at;
      items.push({
        sortKey: ts,
        statusLower: p.status.toLowerCase(),
        paymentStatusLower: p.status.toLowerCase(),
        row: {
          referenceCode: ord.order_code,
          source: "Legacy Order",
          subtotalRm: (Math.max(0, ord.subtotal_sen || 0) / 100).toFixed(2),
          intendedFpxFeeRm: (fpxFeeSen / 100).toFixed(2),
          checkoutTotalRm: (resolved.checkoutTotalSen / 100).toFixed(2),
          amountPaidRm:
            resolved.amountPaidSen === null ? "" : (resolved.amountPaidSen / 100).toFixed(2),
          status: p.status,
          verificationNote: verificationLabel(resolved.verificationState),
          gatewayRef: p.transaction_ref || "N/A",
          timestampMyt: formatCsvMytTimestamp(ts),
        },
      });
    }

    items.sort((a, b) => b.sortKey.localeCompare(a.sortKey));

    const filtered = items
      .filter((item) => {
        if (
          statusFilter !== "all" &&
          item.statusLower !== statusFilter &&
          item.paymentStatusLower !== statusFilter
        ) {
          return false;
        }
        if (searchQuery) {
          const codeMatch = item.row.referenceCode.toLowerCase().includes(searchQuery);
          const refMatch = item.row.gatewayRef.toLowerCase().includes(searchQuery);
          if (!codeMatch && !refMatch) return false;
        }
        return true;
      })
      .map((item) => item.row);

    return csvResponse(buildPaymentsCsv(filtered), `buyu-payments${statusSuffix}.csv`);
  }

  if (scope === "refunds") {
    const [refRes, ordRes] = await Promise.all([
      fetchAllStrict<{
        refund_code: string;
        order_id: string;
        refund_type: string;
        refund_amount_sen: number;
        commission_reversal_sen: number;
        seller_deduction_sen: number;
        status: string;
        refund_ref: string | null;
        completed_at: string | null;
        created_at: string;
      }>((from, to) =>
        service
          .from("order_refunds")
          .select(
            "refund_code,order_id,refund_type,refund_amount_sen,commission_reversal_sen,seller_deduction_sen,status,refund_ref,completed_at,created_at"
          )
          .order("created_at", { ascending: false })
          .order("id", { ascending: false })
          .range(from, to)
      ),
      fetchAllStrict<{ id: string; order_code: string }>((from, to) =>
        service
          .from("orders")
          .select("id,order_code")
          .order("id", { ascending: true })
          .range(from, to)
      ),
    ]);

    if (refRes.error || ordRes.error) {
      return NextResponse.json(
        { error: "Could not assemble refund export data." },
        { status: 503 }
      );
    }

    const orderCodeMap = new Map(ordRes.data.map((o) => [o.id, o.order_code]));
    const rows: RefundCsvRow[] = refRes.data
      .filter((r) => statusFilter === "all" || r.status.toLowerCase() === statusFilter)
      .map((r) => ({
        refundCode: r.refund_code,
        orderCode: orderCodeMap.get(r.order_id) ?? r.order_id.slice(0, 8),
        refundType: r.refund_type,
        refundAmountRm: (r.refund_amount_sen / 100).toFixed(2),
        commissionReversalRm: (r.commission_reversal_sen / 100).toFixed(2),
        sellerDeductionRm: (r.seller_deduction_sen / 100).toFixed(2),
        status: r.status,
        simulatedRef: r.refund_ref || "N/A",
        timestampMyt: formatCsvMytTimestamp(r.completed_at || r.created_at),
      }));

    return csvResponse(buildRefundsCsv(rows), `buyu-refunds${statusSuffix}.csv`);
  }

  if (scope === "withdrawals") {
    const wdrRes = await fetchAllStrict<{
      id: string;
      withdrawal_code: string | null;
      seller_id: string;
      amount_sen: number;
      status: string;
      transfer_ref: string | null;
      masked_bank_summary: string | null;
      completed_at: string | null;
      created_at: string;
    }>((from, to) =>
      service
        .from("payout_requests")
        .select(
          "id,withdrawal_code,seller_id,amount_sen,status,transfer_ref,masked_bank_summary,completed_at,created_at"
        )
        .order("created_at", { ascending: false })
        .order("id", { ascending: false })
        .range(from, to)
    );

    if (wdrRes.error) {
      return NextResponse.json(
        { error: "Could not assemble withdrawal export data." },
        { status: 503 }
      );
    }

    const sellerIds = Array.from(new Set(wdrRes.data.map((w) => w.seller_id)));
    const sellerNameMap = new Map<string, string>();
    if (sellerIds.length > 0) {
      const { data: sellerProfiles } = await service
        .from("profiles")
        .select("id,display_name,full_name")
        .in("id", sellerIds);
      for (const p of (sellerProfiles ?? []) as Array<{
        id: string;
        display_name: string | null;
        full_name: string | null;
      }>) {
        sellerNameMap.set(
          p.id,
          p.display_name?.trim() || p.full_name?.trim() || "UMSKAL Seller"
        );
      }
    }

    const rows: WithdrawalCsvRow[] = wdrRes.data
      .filter((w) => statusFilter === "all" || w.status.toLowerCase() === statusFilter)
      .map((w) => ({
        withdrawalCode: w.withdrawal_code || `WDR-${w.id.slice(0, 6).toUpperCase()}`,
        sellerName: sellerNameMap.get(w.seller_id) ?? "UMSKAL Seller",
        maskedBankDetails: w.masked_bank_summary || "Masked Bank Account",
        withdrawalAmountRm: (w.amount_sen / 100).toFixed(2),
        status: w.status,
        simulatedTransferRef: w.transfer_ref || "N/A",
        timestampMyt: formatCsvMytTimestamp(w.completed_at || w.created_at),
      }));

    return csvResponse(buildWithdrawalsCsv(rows), `buyu-withdrawals${statusSuffix}.csv`);
  }

  // Default: scope === "overview" (combined sanitized financial ledger)
  const [csRes, payRes, ordRes, refRes, wdrRes] = await Promise.all([
    fetchAllStrict<{
      checkout_code: string;
      fpx_fee_sen: number;
      total_paid_sen: number;
      status: string;
      payment_status: string | null;
      transaction_ref: string | null;
      paid_at: string | null;
      created_at: string;
    }>((from, to) =>
      service
        .from("checkout_sessions")
        .select("checkout_code,fpx_fee_sen,total_paid_sen,status,payment_status,transaction_ref,paid_at,created_at")
        .order("created_at", { ascending: false })
        .order("id", { ascending: false })
        .range(from, to)
    ),
    fetchAllStrict<{
      order_id: string;
      amount_sen: number;
      status: string;
      transaction_ref: string | null;
      verified_at: string | null;
      created_at: string;
    }>((from, to) =>
      service
        .from("payments")
        .select("order_id,amount_sen,status,transaction_ref,verified_at,created_at")
        .order("created_at", { ascending: false })
        .order("id", { ascending: false })
        .range(from, to)
    ),
    fetchAllStrict<{
      id: string;
      order_code: string;
      checkout_session_id: string | null;
      subtotal_sen: number;
      fpx_fee_sen: number | null;
      paid_at: string | null;
    }>((from, to) =>
      service
        .from("orders")
        .select("id,order_code,checkout_session_id,subtotal_sen,fpx_fee_sen,paid_at")
        .order("id", { ascending: true })
        .range(from, to)
    ),
    fetchAllStrict<{
      refund_code: string;
      refund_amount_sen: number;
      status: string;
      refund_ref: string | null;
      simulation_mode: boolean;
      completed_at: string | null;
      created_at: string;
    }>((from, to) =>
      service
        .from("order_refunds")
        .select("refund_code,refund_amount_sen,status,refund_ref,simulation_mode,completed_at,created_at")
        .order("created_at", { ascending: false })
        .order("id", { ascending: false })
        .range(from, to)
    ),
    fetchAllStrict<{
      withdrawal_code: string | null;
      amount_sen: number;
      status: string;
      transfer_ref: string | null;
      masked_bank_summary: string | null;
      simulation_mode: boolean | null;
      completed_at: string | null;
      created_at: string;
    }>((from, to) =>
      service
        .from("payout_requests")
        .select("withdrawal_code,amount_sen,status,transfer_ref,masked_bank_summary,simulation_mode,completed_at,created_at")
        .order("created_at", { ascending: false })
        .order("id", { ascending: false })
        .range(from, to)
    ),
  ]);

  if (csRes.error || payRes.error || ordRes.error || refRes.error || wdrRes.error) {
    return NextResponse.json(
      { error: "Could not assemble complete financial export data." },
      { status: 503 }
    );
  }

  const rows: SanitizedFinancialCsvRow[] = [];

  for (const cs of csRes.data) {
    const resolved = resolvePaymentDisplayAmounts({
      source: "unified_checkout",
      checkoutTotalSen: cs.total_paid_sen,
      status: cs.status,
      paymentStatus: cs.payment_status,
      paidAt: cs.paid_at,
    });
    const amountPaidRm =
      resolved.amountPaidSen === null ? "" : (resolved.amountPaidSen / 100).toFixed(2);
    rows.push({
      type: "payment",
      reference: cs.transaction_ref || "N/A",
      orderOrCheckoutCode: cs.checkout_code,
      status: cs.status,
      amountRm: amountPaidRm,
      checkoutTotalRm: (resolved.checkoutTotalSen / 100).toFixed(2),
      amountPaidRm,
      intendedFpxFeeRm: (Math.max(0, cs.fpx_fee_sen || 0) / 100).toFixed(2),
      verificationNote: verificationLabel(resolved.verificationState),
      maskedDestination: "ToyyibPay Sandbox FPX",
      simulationMode: "sandbox",
      timestamp: formatCsvMytTimestamp(cs.paid_at || cs.created_at),
    });
  }

  const standaloneOrders = new Map(
    ordRes.data.filter((o) => !o.checkout_session_id).map((o) => [o.id, o])
  );
  for (const p of payRes.data) {
    const ord = standaloneOrders.get(p.order_id);
    if (!ord) continue;
    const fpxFeeSen = Math.max(0, ord.fpx_fee_sen ?? p.amount_sen - ord.subtotal_sen);
    const resolved = resolvePaymentDisplayAmounts({
      source: "legacy_order",
      checkoutTotalSen: p.amount_sen,
      status: p.status,
      paymentStatus: p.status,
      verifiedAt: p.verified_at,
      orderPaidAt: ord.paid_at,
      orderCheckoutSessionId: ord.checkout_session_id,
    });
    const amountPaidRm =
      resolved.amountPaidSen === null ? "" : (resolved.amountPaidSen / 100).toFixed(2);
    rows.push({
      type: "payment",
      reference: p.transaction_ref || "N/A",
      orderOrCheckoutCode: ord.order_code,
      status: p.status,
      amountRm: amountPaidRm,
      checkoutTotalRm: (resolved.checkoutTotalSen / 100).toFixed(2),
      amountPaidRm,
      intendedFpxFeeRm: (fpxFeeSen / 100).toFixed(2),
      verificationNote: verificationLabel(resolved.verificationState),
      maskedDestination: "ToyyibPay Sandbox FPX (Legacy)",
      simulationMode: "sandbox",
      timestamp: formatCsvMytTimestamp(p.verified_at || p.created_at),
    });
  }

  for (const r of refRes.data) {
    rows.push({
      type: "refund",
      reference: r.refund_ref || r.refund_code,
      orderOrCheckoutCode: r.refund_code,
      status: r.status,
      amountRm: (r.refund_amount_sen / 100).toFixed(2),
      maskedDestination: "Buyer Simulated Refund",
      simulationMode: r.simulation_mode ? "simulated" : "live",
      timestamp: formatCsvMytTimestamp(r.completed_at || r.created_at),
    });
  }

  for (const w of wdrRes.data) {
    rows.push({
      type: "withdrawal",
      reference: w.transfer_ref || w.withdrawal_code || "N/A",
      orderOrCheckoutCode: w.withdrawal_code || "WDR",
      status: w.status,
      amountRm: (w.amount_sen / 100).toFixed(2),
      maskedDestination: w.masked_bank_summary || "Masked Bank Account",
      simulationMode: w.simulation_mode === false ? "live" : "simulated",
      timestamp: formatCsvMytTimestamp(w.completed_at || w.created_at),
    });
  }

  return csvResponse(buildSanitizedFinancialCsv(rows), "buyu-financial-overview.csv");
}
