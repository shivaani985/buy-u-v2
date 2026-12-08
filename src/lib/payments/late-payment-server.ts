import { createHash } from "node:crypto";
import type { SupabaseClient } from "@supabase/supabase-js";

export type LatePaymentResolutionKind = "refunded_late_payment" | "accepted_settlement";

/**
 * Deterministic simulated late-payment refund reference derived from the exact
 * checkout, original payment reference, and expected amount so retries after
 * partial interruption or concurrent invocations remain idempotent without
 * triggering `LATE_PAYMENT_EVIDENCE_CONFLICT`.
 */
export function buildDeterministicLatePaymentRefundRef(
  checkoutSessionId: string,
  originalTransactionRef: string,
  expectedAmountSen: number
): string {
  const digest = createHash("sha256")
    .update(`${checkoutSessionId}:${originalTransactionRef}:${expectedAmountSen}`)
    .digest("hex")
    .slice(0, 12)
    .toUpperCase();
  return `SIM-LATE-RFD-${digest}`;
}

export interface LatePaymentResolutionResult {
  ok: boolean;
  outcome?: string;
  executionRef?: string;
  error?: string;
}

/**
 * Trusted server-side late-payment resolution workflow.
 * Never accepts caller-supplied confirmation flags or refund references as proof:
 * inspects authoritative checkout_sessions state via service_role, records durable
 * execution evidence via `record_late_payment_resolution_evidence_atomic`, and
 * completes the audited coupon/state transition via `admin_resolve_late_payment_coupon_atomic`.
 */
export async function executeAuthorisedLatePaymentResolution(input: {
  checkoutSessionId: string;
  resolution: LatePaymentResolutionKind;
  reason: string;
  adminClient: SupabaseClient;
  serviceClient?: SupabaseClient | null;
}): Promise<LatePaymentResolutionResult> {
  const service =
    input.serviceClient ??
    (await import("../supabase/service")).getServerServiceClient();
  if (!service) {
    return { ok: false, error: "Server financial service is temporarily unavailable." };
  }

  const { data: sessionRow, error: fetchError } = await service
    .from("checkout_sessions")
    .select("id, status, payment_status, paid_at, transaction_ref, total_paid_sen, bill_code")
    .eq("id", input.checkoutSessionId)
    .maybeSingle();

  if (fetchError || !sessionRow) {
    return { ok: false, error: "Checkout session could not be loaded for late-payment resolution." };
  }

  const txRef = typeof sessionRow.transaction_ref === "string" ? sessionRow.transaction_ref.trim() : "";
  const expectedAmountSen = Number(sessionRow.total_paid_sen ?? 0);
  if (!txRef || !Number.isInteger(expectedAmountSen) || expectedAmountSen <= 0) {
    return { ok: false, error: "Checkout session lacks a verified original payment reference or amount." };
  }

  let executionRef: string;
  let evidencePayload: Record<string, unknown>;

  if (input.resolution === "refunded_late_payment") {
    if (
      sessionRow.payment_status !== "late_payment_review" ||
      (sessionRow.status !== "expired" && sessionRow.status !== "cancelled")
    ) {
      return {
        ok: false,
        error: "Checkout is not in an unresolved late-payment review state eligible for simulated refund.",
      };
    }
    // Preserve existing simulated refund convention — deterministic ref makes retries idempotent
    executionRef = buildDeterministicLatePaymentRefundRef(sessionRow.id, txRef, expectedAmountSen);
    evidencePayload = {
      channel: "simulated_refund",
      executed_by_server: true,
      bill_code: sessionRow.bill_code ?? null,
    };
  } else {
    if (
      sessionRow.status !== "paid" ||
      sessionRow.payment_status !== "paid" ||
      !sessionRow.paid_at
    ) {
      return {
        ok: false,
        error: "Checkout is not authoritatively settled as paid.",
      };
    }
    executionRef = txRef;
    evidencePayload = {
      settlement_verified_by_server: true,
      paid_at: sessionRow.paid_at,
    };
  }

  const checkedAt = new Date().toISOString();
  const { error: evidenceError } = await service.rpc("record_late_payment_resolution_evidence_atomic", {
    p_checkout_session_id: sessionRow.id,
    p_resolution_type: input.resolution,
    p_original_transaction_ref: txRef,
    p_expected_amount_sen: expectedAmountSen,
    p_execution_ref: executionRef,
    p_provider_checked_at: checkedAt,
    p_evidence: evidencePayload,
  });

  if (evidenceError) {
    return {
      ok: false,
      error: "Could not record authoritative late-payment execution evidence.",
    };
  }

  const { data: outcome, error: resolveError } = await input.adminClient.rpc(
    "admin_resolve_late_payment_coupon_atomic",
    {
      p_checkout_session_id: sessionRow.id,
      p_resolution: input.resolution,
      p_reason: input.reason,
      p_evidence: {},
    }
  );

  if (resolveError) {
    return {
      ok: false,
      error: resolveError.message || "Could not complete late-payment coupon resolution.",
    };
  }

  return {
    ok: true,
    outcome: String(outcome ?? "resolved"),
    executionRef,
  };
}
