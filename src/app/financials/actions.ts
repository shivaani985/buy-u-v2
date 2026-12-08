"use server";

import { revalidatePath } from "next/cache";
import { isValidUuid } from "@/lib/disputes/validation";
import type { ConfirmedAdminRefund } from "@/lib/financials/admin-data";
import {
  validateBankAccountInput,
  type BankAccountFormInput,
} from "@/lib/financials/bank";
import { encryptBankAccountNumber } from "@/lib/financials/bank-encryption";
import {
  getBankPayoutProvider,
  getRefundExecutionProvider,
} from "@/lib/financials/providers";
import {
  executeSellerWithdrawalFlow,
  type ActiveBankAccountRow,
  type ClaimWithdrawalRow,
  type PersistedPayoutRequestRow,
  type WithdrawalActionResult,
  type WithdrawalActionStatus,
  type WithdrawalPersistenceAdapter,
} from "@/lib/financials/withdrawal-service";
import { evaluateSellerEligibility } from "@/lib/seller/validation";
import { getSessionSummary } from "@/lib/supabase/server";
import { getServerServiceClient } from "@/lib/supabase/service";

export interface ActionFeedback {
  ok: boolean;
  message: string;
  reference?: string;
  status?: WithdrawalActionStatus;
  requiresDestinationRefresh?: boolean;
}

// -----------------------------------------------------------------------------
// Phase 6D.3: Seller Bank Account Management (Student-only, AES-256-GCM at rest)
// -----------------------------------------------------------------------------
export async function saveSellerBankAccountAction(
  input: BankAccountFormInput
): Promise<ActionFeedback> {
  const session = await getSessionSummary();
  const eligibility = evaluateSellerEligibility(session);
  const sellerId = session.profile?.id;
  if (!eligibility.eligible) {
    return {
      ok: false,
      message: eligibility.message || "Only active verified students can register bank details.",
    };
  }
  if (!sellerId) {
    return { ok: false, message: "Seller account not found." };
  }

  const check = validateBankAccountInput(input);
  if (!check.ok) {
    return { ok: false, message: check.error };
  }

  const service = getServerServiceClient();
  if (!service) {
    return { ok: false, message: "Database service unavailable." };
  }

  let encrypted: string;
  try {
    encrypted = encryptBankAccountNumber(check.accountNumber);
  } catch {
    return {
      ok: false,
      message: "Bank encryption service is not configured on the server.",
    };
  }

  const { error } = await service.rpc("upsert_seller_bank_account_secure", {
    p_seller_id: sellerId,
    p_bank_name: check.bankName,
    p_account_holder_name: check.accountHolderName,
    p_account_number_encrypted: encrypted,
    p_account_number_last4: check.last4,
    p_account_number_masked: check.masked,
  });

  if (error) {
    return {
      ok: false,
      message: "Could not save bank account details right now.",
    };
  }

  revalidatePath("/seller/bank");
  revalidatePath("/seller/withdrawals");
  revalidatePath("/seller");
  return {
    ok: true,
    message: `Bank account saved (${check.bankName} · ${check.masked}). Status: Account Details Validated.`,
  };
}

export async function deactivateSellerBankAccountAction(): Promise<ActionFeedback> {
  const session = await getSessionSummary();
  const eligibility = evaluateSellerEligibility(session);
  const sellerId = session.profile?.id;
  if (!eligibility.eligible || !sellerId) {
    return { ok: false, message: "Seller verification required." };
  }

  const service = getServerServiceClient();
  if (!service) {
    return { ok: false, message: "Database service unavailable." };
  }

  const { error } = await service.rpc("deactivate_seller_bank_account_secure", {
    p_seller_id: sellerId,
  });

  if (error) {
    if (error.message.includes("ACTIVE_WITHDRAWAL_IN_PROGRESS")) {
      return {
        ok: false,
        message: "Cannot deactivate bank account while a withdrawal is still processing.",
      };
    }
    return { ok: false, message: "Could not deactivate bank account." };
  }

  revalidatePath("/seller/bank");
  revalidatePath("/seller/withdrawals");
  revalidatePath("/seller");
  return { ok: true, message: "Payout bank account deactivated." };
}

// -----------------------------------------------------------------------------
// Phase 6D.4: Automated Seller Withdrawals (NO manual admin approval!)
// -----------------------------------------------------------------------------
export async function requestSellerWithdrawalAction(input: {
  amountSen: number;
  idempotencyKey?: string;
  expectedBankSummary?: string;
}): Promise<ActionFeedback> {
  const session = await getSessionSummary();
  const eligibility = evaluateSellerEligibility(session);
  const sellerId = session.profile?.id;
  if (!eligibility.eligible) {
    return {
      ok: false,
      message: eligibility.message || "Only active verified students can withdraw earnings.",
    };
  }
  if (!sellerId) {
    return { ok: false, message: "Seller account not found." };
  }

  const service = getServerServiceClient();
  if (!service) {
    return { ok: false, message: "Database service unavailable." };
  }

  const adapter: WithdrawalPersistenceAdapter = {
    async findExistingByIdempotencyKey(sid, key) {
      const { data, error } = await service
        .from("payout_requests")
        .select(
          "id,withdrawal_code,amount_sen,masked_bank_summary,status,transfer_ref,failure_reason,reconciliation_reason,completed_at"
        )
        .eq("seller_id", sid)
        .eq("idempotency_key", key)
        .maybeSingle();
      return {
        data: (data as PersistedPayoutRequestRow | null) ?? null,
        error: error ? { message: error.message } : null,
      };
    },
    async getActiveValidatedBank(sid) {
      const { data, error } = await service
        .from("seller_payout_accounts")
        .select(
          "bank_name,account_holder_name,account_number_masked,validation_status,is_active,account_number_encrypted"
        )
        .eq("seller_id", sid)
        .maybeSingle();
      return {
        data: (data as ActiveBankAccountRow | null) ?? null,
        error: error ? { message: error.message } : null,
      };
    },
    async claimWithdrawalAtomic({ sellerId: sid, amountSen, idempotencyKey }) {
      const { data, error } = await service.rpc("create_seller_withdrawal_atomic", {
        p_seller_id: sid,
        p_amount_sen: amountSen,
        p_idempotency_key: idempotencyKey,
      });
      const row = (Array.isArray(data) ? data[0] : data) as ClaimWithdrawalRow | undefined;
      return {
        data: row ?? null,
        error: error ? { message: error.message } : null,
      };
    },
    async recordProviderOutcomeAtomic({
      attemptToken,
      providerOutcome,
      simulationRef,
      reason,
    }) {
      const { error } = await service.rpc("record_provider_attempt_outcome_atomic", {
        p_attempt_token: attemptToken,
        p_provider_outcome: providerOutcome,
        p_simulation_ref: simulationRef,
        p_reason: reason,
      });
      return { error: error ? { message: error.message } : null };
    },
    async finalizeWithdrawalAtomic({
      withdrawalId,
      attemptToken,
      outcome,
      transferRef,
      failureReason,
    }) {
      const { data, error } = await service.rpc("finalize_seller_withdrawal_atomic", {
        p_withdrawal_id: withdrawalId,
        p_attempt_token: attemptToken,
        p_outcome: outcome,
        p_transfer_ref: transferRef,
        p_failure_reason: failureReason,
      });
      return {
        data: typeof data === "string" ? data : null,
        error: error ? { message: error.message } : null,
      };
    },
    async getPersistedWithdrawal(sid, withdrawalId) {
      const { data, error } = await service
        .from("payout_requests")
        .select(
          "id,withdrawal_code,amount_sen,masked_bank_summary,status,transfer_ref,failure_reason,reconciliation_reason,completed_at"
        )
        .eq("seller_id", sid)
        .eq("id", withdrawalId)
        .maybeSingle();
      return {
        data: (data as PersistedPayoutRequestRow | null) ?? null,
        error: error ? { message: error.message } : null,
      };
    },
    async countReservedAllocations(withdrawalId) {
      const { count, error } = await service
        .from("payout_allocations")
        .select("id", { count: "exact", head: true })
        .eq("payout_request_id", withdrawalId)
        .eq("status", "reserved");
      return {
        count: typeof count === "number" ? count : null,
        error: error ? { message: error.message } : null,
      };
    },
  };

  const result: WithdrawalActionResult = await executeSellerWithdrawalFlow({
    sellerId,
    amountSen: input.amountSen,
    idempotencyKey: input.idempotencyKey,
    expectedBankSummary: input.expectedBankSummary,
    adapter,
    provider: getBankPayoutProvider(),
  });

  revalidatePath("/seller/withdrawals");
  revalidatePath("/seller");
  revalidatePath("/admin");

  return result;
}

export async function adminExecuteRefundAction(
  refundId: string
): Promise<ActionFeedback & { refund?: ConfirmedAdminRefund }> {
  if (!isValidUuid(refundId)) {
    return { ok: false, message: "Invalid refund reference." };
  }
  const session = await getSessionSummary();
  const adminId = session.profile?.id;
  if (!session.isAuthenticated || !session.isActiveAdmin || !adminId) {
    return { ok: false, message: "Active administrator access required." };
  }
  const service = getServerServiceClient();
  if (!service) return { ok: false, message: "Database service unavailable." };

  const readSucceededRefund = async (): Promise<ConfirmedAdminRefund | undefined> => {
    const { data } = await service.from("order_refunds")
      .select("status,refund_ref,completed_at").eq("id", refundId).maybeSingle();
    return data?.status === "succeeded"
      ? { status: "succeeded", refundRef: data.refund_ref, completedAt: data.completed_at }
      : undefined;
  };

  const { data: claimRows, error: claimErr } = await service.rpc(
    "claim_order_refund_execution_atomic",
    { p_refund_id: refundId, p_admin_id: adminId }
  );

  if (claimErr) {
    if (claimErr.message.includes("ORDER_ALREADY_REFUNDED")) {
      return { ok: false, message: "This order already has a completed refund." };
    }
    return { ok: false, message: "Could not claim refund execution." };
  }

  const row = (Array.isArray(claimRows) ? claimRows[0] : claimRows) as
    | {
        action: string;
        attempt_token: string | null;
        logical_tx_id: string;
        refund_code: string;
        refund_amount: number;
        refund_type: string;
        order_id: string;
      }
    | undefined;

  if (!row) return { ok: false, message: "Unexpected refund claim response." };
  if (row.action === "already_succeeded") {
    revalidatePath("/admin");
    return { ok: true, message: `Refund ${row.refund_code} was already finalized.`, refund: await readSucceededRefund() };
  }
  if (row.action !== "claimed" || !row.attempt_token) {
    return {
      ok: false,
      message: `Refund ${row.refund_code} cannot be executed right now (${row.action}).`,
    };
  }

  // Read coupon-aware funding split before invoking any external refund provider
  const { data: refundDetail } = await service
    .from("order_refunds")
    .select("buyer_refund_sen,subsidy_recovery_sen,provider")
    .eq("id", refundId)
    .maybeSingle();

  const buyerRefundSen =
    refundDetail && typeof refundDetail.buyer_refund_sen === "number"
      ? refundDetail.buyer_refund_sen
      : row.refund_amount;
  const subsidyRecoverySen =
    refundDetail && typeof refundDetail.subsidy_recovery_sen === "number"
      ? refundDetail.subsidy_recovery_sen
      : 0;
  const isSubsidyOnlySettlement =
    buyerRefundSen === 0 &&
    subsidyRecoverySen > 0 &&
    refundDetail?.provider === "internal_subsidy_recovery";

  let outcome: "succeeded" | "failed" | "reconciliation_required" = "failed";
  let refundRef: string | null = null;
  let failureReason: string | null = null;

  if (isSubsidyOnlySettlement) {
    // Never send a zero-value payment refund request to the external provider
    outcome = "succeeded";
    refundRef = `INT-SUB-${row.refund_code.replace(/^RFD-/, "")}`;
    failureReason = null;
  } else if (buyerRefundSen <= 0) {
    outcome = "failed";
    failureReason = "Refusing zero-value buyer refund outside internal subsidy settlement.";
  } else {
    try {
      const provider = getRefundExecutionProvider();
      const res = await provider.executeRefund({
        refundCode: row.refund_code,
        orderId: row.order_id,
        amountSen: buyerRefundSen,
        idempotencyKey: row.logical_tx_id || `rfd-${refundId}`,
      });
      outcome = res.outcome;
      refundRef = res.refundRef ?? null;
      failureReason = res.failureReason ?? null;
    } catch (err) {
      outcome = "reconciliation_required";
      failureReason = err instanceof Error ? err.message : "Provider error";
    }
  }

  // Persist authoritative provider outcome BEFORE finalization (P0.5)
  await service.rpc("record_provider_attempt_outcome_atomic", {
    p_attempt_token: row.attempt_token,
    p_provider_outcome: outcome,
    p_simulation_ref: refundRef,
    p_reason: failureReason,
  });

  const { data: finalStatus, error: finalizeError } = await service.rpc("finalize_order_refund_atomic", {
    p_refund_id: refundId,
    p_attempt_token: row.attempt_token,
    p_outcome: outcome,
    p_refund_ref: refundRef,
    p_failure_reason: failureReason,
  });

  revalidatePath("/admin", "layout");
  revalidatePath("/orders");
  revalidatePath("/orders/[orderId]", "page");
  revalidatePath("/seller/orders/[orderId]", "page");
  revalidatePath("/seller/disputes");
  revalidatePath("/seller/orders");
  revalidatePath("/seller");
  revalidatePath("/seller/withdrawals");
  revalidatePath("/notifications");

  const refund = await readSucceededRefund();
  if (refund) {
    return {
      ok: true,
      refund,
      reference: refund.refundRef ?? row.refund_code,
      message: `Simulated refund finalized (${row.refund_code}).`,
    };
  }
  if (finalizeError || finalStatus !== outcome || outcome === "succeeded") {
    return { ok: false, message: "Refund completion could not be confirmed. Check its current status before retrying." };
  }
  return {
    ok: false,
    message: `Refund execution did not succeed (${outcome}: ${failureReason}). Order earnings remain frozen.`,
  };
}

/**
 * Evidence-based durable recovery check (P0.4 / P0.5).
 * NEVER releases reserved/frozen funds on admin note or elapsed time alone;
 * only finalizes from trusted persisted provider evidence.
 */
export async function adminRunSafeRecoveryAction(input: {
  entityType: "withdrawal" | "refund";
  entityId: string;
}): Promise<ActionFeedback> {
  if (!isValidUuid(input.entityId)) {
    return { ok: false, message: "Invalid financial reference." };
  }
  const session = await getSessionSummary();
  const adminId = session.profile?.id;
  if (!session.isAuthenticated || !session.isActiveAdmin || !adminId) {
    return { ok: false, message: "Active administrator access required." };
  }
  const service = getServerServiceClient();
  if (!service) return { ok: false, message: "Database service unavailable." };

  const { data, error } = await service.rpc("recover_financial_execution_atomic", {
    p_entity_type: input.entityType,
    p_entity_id: input.entityId,
    p_admin_id: adminId,
  });

  if (error) {
    return {
      ok: false,
      message: "Could not run safe recovery check right now.",
    };
  }

  // Only audit meaningful recovery outcomes (never no-op already_* checks).
  // Distinguish recovery admin (adminId) from original execution initiator.
  // Never turn a successful financial recovery into a false failure if audit logging fails.
  const outcomeStr = String(data ?? "").trim().toLowerCase();
  if (
    outcomeStr === "paid" ||
    outcomeStr === "succeeded" ||
    outcomeStr === "failed" ||
    outcomeStr === "held_uncertain"
  ) {
    try {
      let targetRef: string | null = null;
      let initiatorId: string | null = null;
      if (input.entityType === "refund") {
        const { data: rRow } = await service
          .from("order_refunds")
          .select("refund_code,initiated_by")
          .eq("id", input.entityId)
          .maybeSingle();
        const r = rRow as { refund_code?: string | null; initiated_by?: string | null } | null;
        targetRef = r?.refund_code ?? null;
        initiatorId = r?.initiated_by ?? null;
      } else {
        const { data: wRow } = await service
          .from("payout_requests")
          .select("withdrawal_code,processed_by")
          .eq("id", input.entityId)
          .maybeSingle();
        const w = wRow as { withdrawal_code?: string | null; processed_by?: string | null } | null;
        targetRef = w?.withdrawal_code ?? null;
        initiatorId = w?.processed_by ?? null;
      }
      await service.rpc("admin_log_financial_recovery_audit", {
        p_admin_id: adminId,
        p_entity_type: input.entityType,
        p_entity_id: input.entityId,
        p_outcome: outcomeStr,
        p_target_ref: targetRef,
        p_initiator_id: initiatorId,
      });
    } catch {
      // Non-blocking until Phase A-B SQL migration is applied
    }
  }

  revalidatePath("/admin", "layout");
  revalidatePath("/seller/withdrawals");
  revalidatePath("/seller");
  revalidatePath("/orders");
  revalidatePath("/orders/[orderId]", "page");
  revalidatePath("/seller/orders/[orderId]", "page");

  if (data === "paid" || data === "succeeded") {
    if (input.entityType === "refund") {
      revalidatePath("/seller/orders");
      revalidatePath("/seller/disputes");
      revalidatePath("/notifications");
    }
    return {
      ok: true,
      message: `Recovered from persisted provider evidence: finalized as ${data}.`,
    };
  }
  if (data === "failed") {
    return {
      ok: true,
      message: input.entityType === "refund"
        ? "Refund failure verified. Order earnings remain frozen."
        : "Recovered from verified provider failure: marked failed and released reserved allocations once.",
    };
  }
  if (data === "held_uncertain") {
    return {
      ok: false,
      message:
        "Provider outcome remains uncertain (no definitive persisted failure or success). Funds remain safely reserved.",
    };
  }
  return {
    ok: true,
    message: `Recovery check result: ${String(data)}.`,
  };
}
