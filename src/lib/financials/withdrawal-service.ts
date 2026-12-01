import crypto from "node:crypto";
import { MIN_WITHDRAWAL_SEN } from "./policy.ts";
import type { BankPayoutProvider } from "./providers.ts";
import { MAX_WITHDRAWAL_DB_INT_SEN } from "../seller/validation.ts";

export type WithdrawalActionStatus =
  | "paid"
  | "failed"
  | "processing"
  | "pending"
  | "reconciliation_required"
  | "rejected"
  | "conflict"
  | "unconfirmed";

export interface WithdrawalActionResult {
  ok: boolean;
  message: string;
  reference?: string;
  status?: WithdrawalActionStatus;
  requiresDestinationRefresh?: boolean;
}

export interface PersistedPayoutRequestRow {
  id: string;
  withdrawal_code: string;
  amount_sen: number;
  masked_bank_summary: string | null;
  status: string;
  transfer_ref: string | null;
  failure_reason: string | null;
  reconciliation_reason?: string | null;
  completed_at?: string | null;
}

export interface ActiveBankAccountRow {
  bank_name: string;
  account_holder_name: string;
  account_number_masked: string | null;
  validation_status: string | null;
  is_active: boolean | null;
  account_number_encrypted: string | null;
}

export interface ClaimWithdrawalRow {
  action: string;
  withdrawal_id: string;
  withdrawal_code: string;
  amount_sen: number;
  attempt_token: string | null;
  masked_bank_summary: string;
}

export interface WithdrawalPersistenceAdapter {
  findExistingByIdempotencyKey(
    sellerId: string,
    idempotencyKey: string
  ): Promise<{ data: PersistedPayoutRequestRow | null; error: { message: string } | null }>;
  getActiveValidatedBank(
    sellerId: string
  ): Promise<{ data: ActiveBankAccountRow | null; error: { message: string } | null }>;
  claimWithdrawalAtomic(params: {
    sellerId: string;
    amountSen: number;
    idempotencyKey: string;
  }): Promise<{ data: ClaimWithdrawalRow | null; error: { message: string } | null }>;
  recordProviderOutcomeAtomic(params: {
    attemptToken: string;
    providerOutcome: "paid" | "failed" | "reconciliation_required";
    simulationRef: string | null;
    reason: string | null;
  }): Promise<{ error: { message: string } | null }>;
  finalizeWithdrawalAtomic(params: {
    withdrawalId: string;
    attemptToken: string;
    outcome: "paid" | "failed" | "reconciliation_required";
    transferRef: string | null;
    failureReason: string | null;
  }): Promise<{ data: string | null; error: { message: string } | null }>;
  getPersistedWithdrawal(
    sellerId: string,
    withdrawalId: string
  ): Promise<{ data: PersistedPayoutRequestRow | null; error: { message: string } | null }>;
  countReservedAllocations(
    withdrawalId: string
  ): Promise<{ count: number | null; error: { message: string } | null }>;
}

export function formatMaskedBankSummary(bank: {
  bank_name: string;
  account_holder_name: string;
  account_number_masked: string | null;
}): string {
  return `${bank.bank_name} · ${bank.account_number_masked || "****"} (${bank.account_holder_name})`;
}

async function buildAuthoritativeFeedback(
  persisted: PersistedPayoutRequestRow,
  adapter: WithdrawalPersistenceAdapter,
  fallbackReason?: string | null
): Promise<WithdrawalActionResult> {
  const status = (persisted.status ?? "").toLowerCase();
  const code = persisted.withdrawal_code;

  if (status === "paid") {
    const refLabel = persisted.transfer_ref ? ` · Ref ${persisted.transfer_ref}` : "";
    return {
      ok: true,
      status: "paid",
      reference: persisted.transfer_ref ?? code,
      message: `Simulated bank transfer completed (${code}${refLabel}). No real bank transfer occurred (FYP simulation).`,
    };
  }

  if (status === "failed") {
    const reason = persisted.failure_reason || fallbackReason || "provider declined transfer";
    const allocCheck = await adapter.countReservedAllocations(persisted.id);
    if (!allocCheck.error && allocCheck.count === 0) {
      return {
        ok: false,
        status: "failed",
        reference: code,
        message: `Withdrawal ${code} failed (${reason}). Your reserved balance has been restored.`,
      };
    }
    return {
      ok: false,
      status: "failed",
      reference: code,
      message: `Withdrawal ${code} failed (${reason}), but release of reserved funds could not be confirmed yet. Check your balance before submitting a new request.`,
    };
  }

  if (status === "reconciliation_required") {
    return {
      ok: false,
      status: "reconciliation_required",
      reference: code,
      message: `Withdrawal ${code} is held for reconciliation. Your funds remain reserved until verified recovery completes.`,
    };
  }

  if (status === "rejected") {
    return {
      ok: false,
      status: "rejected",
      reference: code,
      message: `Withdrawal ${code} was rejected${persisted.failure_reason ? ` (${persisted.failure_reason})` : ""}.`,
    };
  }

  return {
    ok: false,
    status: status === "pending" ? "pending" : "processing",
    reference: code,
    message: `Withdrawal ${code} is still processing and awaits final confirmation. Your funds remain reserved; check your withdrawal history instead of submitting a duplicate request.`,
  };
}

function hasIntentConflict(
  existing: { amount_sen: number; masked_bank_summary: string | null },
  requestedAmountSen: number,
  expectedBankSummary?: string
): boolean {
  if (existing.amount_sen !== requestedAmountSen) return true;
  const expected = expectedBankSummary?.trim();
  if (expected && existing.masked_bank_summary && existing.masked_bank_summary !== expected) {
    return true;
  }
  return false;
}

export async function executeSellerWithdrawalFlow(input: {
  sellerId: string;
  amountSen: number;
  idempotencyKey?: string;
  expectedBankSummary?: string;
  adapter: WithdrawalPersistenceAdapter;
  provider: BankPayoutProvider;
}): Promise<WithdrawalActionResult> {
  const { sellerId, adapter, provider } = input;

  const rawAmount = Number(input.amountSen);
  if (
    !Number.isSafeInteger(rawAmount) ||
    rawAmount < MIN_WITHDRAWAL_SEN ||
    rawAmount > MAX_WITHDRAWAL_DB_INT_SEN
  ) {
    if (Number.isSafeInteger(rawAmount) && rawAmount > MAX_WITHDRAWAL_DB_INT_SEN) {
      return {
        ok: false,
        message: "Withdrawal amount exceeds the supported numeric limit.",
      };
    }
    return {
      ok: false,
      message: `Minimum withdrawal is RM ${(MIN_WITHDRAWAL_SEN / 100).toFixed(2)}.`,
    };
  }
  const amountSen = rawAmount;

  let idempotencyKey: string;
  if (input.idempotencyKey !== undefined) {
    const trimmed = input.idempotencyKey.trim();
    if (trimmed.length < 8 || trimmed.length > 128) {
      return {
        ok: false,
        message: "Invalid withdrawal request key. Refresh the page and try again.",
      };
    }
    idempotencyKey = trimmed;
  } else {
    idempotencyKey = `wdr-${sellerId}-${Date.now()}-${crypto.randomBytes(4).toString("hex")}`;
  }

  const expectedBank = input.expectedBankSummary?.trim() || undefined;

  // 1. Check for an existing request with this logical intent key before reserving or calling provider
  if (input.idempotencyKey !== undefined) {
    const existingRes = await adapter.findExistingByIdempotencyKey(sellerId, idempotencyKey);
    if (existingRes.error) {
      return {
        ok: false,
        status: "unconfirmed",
        message:
          "Could not verify whether this withdrawal was already recorded. Refresh your withdrawal history before trying again.",
      };
    }
    if (existingRes.data) {
      if (hasIntentConflict(existingRes.data, amountSen, expectedBank)) {
        return {
          ok: false,
          status: "conflict",
          reference: existingRes.data.withdrawal_code,
          message:
            "This withdrawal key is already bound to a different amount or payout destination. Start a new withdrawal request instead.",
        };
      }
      return buildAuthoritativeFeedback(existingRes.data, adapter);
    }
  }

  // 2. Stale-destination preflight check (reduces stale confirmation risk; atomic DB check requires separate RPC migration)
  // shortcut: application-layer preflight cannot close the micro-window before SQL lock; see proposed migration in SH07-A report
  if (expectedBank) {
    const bankRes = await adapter.getActiveValidatedBank(sellerId);
    if (bankRes.error) {
      return {
        ok: false,
        message: "Could not verify your active payout bank account right now. Please try again.",
      };
    }
    const b = bankRes.data;
    if (
      !b ||
      b.is_active !== true ||
      b.validation_status !== "validated" ||
      !b.account_number_encrypted?.startsWith("v1:")
    ) {
      return {
        ok: false,
        requiresDestinationRefresh: true,
        message: "Register a valid Malaysian payout bank account before withdrawing.",
      };
    }
    const currentSummary = formatMaskedBankSummary(b);
    if (currentSummary !== expectedBank) {
      return {
        ok: false,
        requiresDestinationRefresh: true,
        message:
          "Your active payout bank account changed since confirmation opened. Review the updated destination before withdrawing.",
      };
    }
  }

  // 3. Atomic balance reservation & idempotency claim
  const claimRes = await adapter.claimWithdrawalAtomic({
    sellerId,
    amountSen,
    idempotencyKey,
  });

  if (claimRes.error) {
    const msg = claimRes.error.message;
    if (msg.includes("NO_ACTIVE_BANK_ACCOUNT")) {
      return {
        ok: false,
        requiresDestinationRefresh: true,
        message: "Register a valid Malaysian payout bank account before withdrawing.",
      };
    }
    if (msg.includes("INSUFFICIENT_AVAILABLE_BALANCE")) {
      return {
        ok: false,
        message:
          "Requested amount exceeds your available balance. Completed order earnings become available when their buyer protection period ends.",
      };
    }
    if (msg.includes("BELOW_MINIMUM_WITHDRAWAL")) {
      return { ok: false, message: "Minimum withdrawal is RM 2.00." };
    }
    if (msg.includes("FORBIDDEN_ACTIVE_STUDENT_ONLY")) {
      return {
        ok: false,
        message: "Only active verified students can withdraw earnings.",
      };
    }
    return {
      ok: false,
      message: "Could not reserve withdrawal balance right now.",
    };
  }

  const row = claimRes.data;
  if (!row) {
    return { ok: false, message: "Unexpected withdrawal reservation response." };
  }

  // Existing request returned by atomic RPC (e.g. concurrent duplicate race)
  if (row.action === "existing" || !row.attempt_token) {
    if (hasIntentConflict(row, amountSen, expectedBank)) {
      return {
        ok: false,
        status: "conflict",
        reference: row.withdrawal_code,
        message:
          "This withdrawal key is already bound to a different amount or payout destination. Start a new withdrawal request instead.",
      };
    }
    const persistedRes = await adapter.getPersistedWithdrawal(sellerId, row.withdrawal_id);
    if (persistedRes.error || !persistedRes.data) {
      return {
        ok: false,
        status: "unconfirmed",
        reference: row.withdrawal_code,
        message: `Withdrawal ${row.withdrawal_code} already exists, but its current status could not be confirmed. Refresh your withdrawal history.`,
      };
    }
    return buildAuthoritativeFeedback(persistedRes.data, adapter);
  }

  // 4. Execute automatic simulated bank disbursement
  let outcome: "paid" | "failed" | "reconciliation_required" = "reconciliation_required";
  let transferRef: string | null = null;
  let failureReason: string | null = null;

  try {
    const res = await provider.executeDisbursement({
      withdrawalCode: row.withdrawal_code,
      sellerId,
      amountSen: row.amount_sen,
      idempotencyKey,
      bankName: row.masked_bank_summary.split("·")[0]?.trim() || "Malaysian Bank",
      accountLast4: row.masked_bank_summary.match(/\*{4}(\d{4})/)?.[1] ?? "0000",
    });
    outcome = res.outcome;
    transferRef = res.transferRef ?? null;
    failureReason = res.failureReason ?? null;
  } catch (err) {
    outcome = "reconciliation_required";
    failureReason =
      err instanceof Error ? err.message : "Simulated bank provider error";
  }

  // 5. Persist provider outcome and inspect result
  const recordRes = await adapter.recordProviderOutcomeAtomic({
    attemptToken: row.attempt_token,
    providerOutcome: outcome,
    simulationRef: transferRef,
    reason: failureReason,
  });

  // 6. Attempt finalization only when provider evidence persisted (or when marking uncertain reconciliation_required)
  let finalizeFailed = Boolean(recordRes.error);
  if (!recordRes.error || outcome === "reconciliation_required") {
    const finalizeRes = await adapter.finalizeWithdrawalAtomic({
      withdrawalId: row.withdrawal_id,
      attemptToken: row.attempt_token,
      outcome: recordRes.error ? "reconciliation_required" : outcome,
      transferRef: recordRes.error ? null : transferRef,
      failureReason: recordRes.error
        ? "Provider outcome persistence failed; held for reconciliation."
        : failureReason,
    });
    if (finalizeRes.error) {
      finalizeFailed = true;
    }
  }

  // 7. Always confirm authoritative persisted withdrawal state before returning terminal feedback
  const persistedRes = await adapter.getPersistedWithdrawal(sellerId, row.withdrawal_id);
  if (persistedRes.error || !persistedRes.data) {
    return {
      ok: false,
      status: "unconfirmed",
      reference: row.withdrawal_code,
      message: `Withdrawal ${row.withdrawal_code} was submitted, but its final status could not be confirmed right now. Refresh your withdrawal history before making another request.`,
    };
  }

  const feedback = await buildAuthoritativeFeedback(persistedRes.data, adapter, failureReason);
  if (finalizeFailed && feedback.status === "processing") {
    return {
      ...feedback,
      message: `Withdrawal ${row.withdrawal_code} could not be finalized yet and remains reserved for reconciliation. Check your withdrawal history instead of submitting a duplicate request.`,
    };
  }
  return feedback;
}
