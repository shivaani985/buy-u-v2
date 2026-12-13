"use client";

import { useEffect, useRef, useState, useSyncExternalStore } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import {
  AlertCircle,
  ArrowRight,
  ArrowUpRight,
  CalendarClock,
  CheckCircle2,
  ChevronLeft,
  ChevronRight,
  Clock,
  Info,
  Landmark,
  Loader2,
  Lock,
  RefreshCw,
  ShieldCheck,
  Wallet,
  X,
} from "lucide-react";
import { requestSellerWithdrawalAction } from "@/app/financials/actions";
import {
  formatMytDateTime,
  MIN_WITHDRAWAL_SEN,
  WITHDRAWAL_FEE_SEN,
} from "@/lib/financials/policy";
import { formatCurrencySen } from "@/lib/format";
import type { SellerFinancialSummary } from "@/lib/seller/financials";
import {
  parseWithdrawalAmountToSen,
  validateWithdrawalAmountInput,
} from "@/lib/seller/validation";

const PENDING_INTENT_STORAGE_KEY = "buyu_pending_withdrawal_intent_v1";

interface PendingWithdrawalIntent {
  key: string;
  amountSen: number;
  destination: string;
}

export type WithdrawalHistoryStatusFilter =
  | "all"
  | "processing"
  | "paid"
  | "failed";

export interface SellerWithdrawalHistoryItem {
  id: string;
  withdrawalCode: string;
  amountSen: number;
  maskedBankSummary: string;
  status: string;
  transferRef: string | null;
  failureReason: string | null;
  createdAt: string;
  completedAt: string | null;
}

interface ActiveBankDetails {
  bankName: string;
  accountNumberMasked: string;
  accountHolderName: string;
}

interface SellerWithdrawalsClientProps {
  financials: SellerFinancialSummary;
  bankAvailable?: boolean;
  activeBankSummary: string | null;
  activeBankDetails?: ActiveBankDetails | null;
  historyAvailable?: boolean;
  withdrawals: SellerWithdrawalHistoryItem[];
  totalHistoryCount?: number;
  historyPage?: number;
  historyPageSize?: number;
  historyStatusFilter?: WithdrawalHistoryStatusFilter;
}

function createWithdrawalIntentKey(): string {
  if (typeof crypto !== "undefined" && typeof crypto.randomUUID === "function") {
    return `wdr-ui-${crypto.randomUUID()}`;
  }
  return `wdr-ui-${Date.now()}-${Math.random().toString(36).slice(2, 10)}`;
}

function readStoredIntentRaw(): string | null {
  if (typeof window === "undefined") return null;
  try {
    return window.sessionStorage.getItem(PENDING_INTENT_STORAGE_KEY);
  } catch {
    return null;
  }
}

function parseStoredIntent(raw: string | null): PendingWithdrawalIntent | null {
  if (!raw) return null;
  try {
    const parsed = JSON.parse(raw) as Partial<PendingWithdrawalIntent>;
    if (
      typeof parsed.key === "string" &&
      parsed.key.length >= 8 &&
      typeof parsed.amountSen === "number" &&
      Number.isSafeInteger(parsed.amountSen) &&
      typeof parsed.destination === "string" &&
      parsed.destination.length > 0
    ) {
      return {
        key: parsed.key,
        amountSen: parsed.amountSen,
        destination: parsed.destination,
      };
    }
    return null;
  } catch {
    return null;
  }
}

const INTENT_CHANGE_EVENT = "buyu:withdrawal-intent-change";

function subscribeStoredIntent(callback: () => void): () => void {
  if (typeof window === "undefined") return () => {};
  window.addEventListener("storage", callback);
  window.addEventListener(INTENT_CHANGE_EVENT, callback);
  return () => {
    window.removeEventListener("storage", callback);
    window.removeEventListener(INTENT_CHANGE_EVENT, callback);
  };
}

function writeStoredIntent(intent: PendingWithdrawalIntent | null): void {
  if (typeof window === "undefined") return;
  try {
    if (!intent) {
      window.sessionStorage.removeItem(PENDING_INTENT_STORAGE_KEY);
    } else {
      window.sessionStorage.setItem(
        PENDING_INTENT_STORAGE_KEY,
        JSON.stringify(intent)
      );
    }
    window.dispatchEvent(new Event(INTENT_CHANGE_EVENT));
  } catch {
    // Ignore storage unavailability
  }
}

function getWithdrawalStatusPill(status: string): {
  label: string;
  className: string;
} {
  const s = (status ?? "").toLowerCase();
  if (s === "paid") {
    return {
      label: "Paid",
      className: "border-[#A6F4C5] bg-[#ECFDF3] text-[#027A48]",
    };
  }
  if (s === "processing" || s === "pending") {
    return {
      label: s === "processing" ? "Processing" : "Pending",
      className: "border-[#B9DCFB] bg-[#E4F0FC] text-[#14538A]",
    };
  }
  if (s === "reconciliation_required") {
    return {
      label: "Under Reconciliation",
      className: "border-[#FCD9BD] bg-[#FEF3E6] text-[#B54708]",
    };
  }
  if (s === "failed") {
    return {
      label: "Failed",
      className: "border-[#F9C6C2] bg-[#FEF2F2] text-[#B42318]",
    };
  }
  return {
    label: status.replace(/_/g, " "),
    className: "border-[#E2E0EB] bg-[#F0EEF3] text-[#4A4656]",
  };
}

function buildHistoryHref(
  status: WithdrawalHistoryStatusFilter,
  page: number
): string {
  const params = new URLSearchParams();
  if (status !== "all") params.set("status", status);
  if (page > 1) params.set("page", String(page));
  const qs = params.toString();
  return qs ? `/seller/withdrawals?${qs}` : "/seller/withdrawals";
}

function parseBankDisplay(
  activeBankSummary: string | null,
  details?: ActiveBankDetails | null
): { bankName: string; masked: string } | null {
  if (details) {
    return {
      bankName: details.bankName,
      masked: details.accountNumberMasked,
    };
  }
  if (!activeBankSummary) return null;
  const parts = activeBankSummary.split("·");
  const bankName = parts[0]?.trim() || activeBankSummary;
  const maskedMatch = activeBankSummary.match(/\*+\d{4}/);
  return {
    bankName,
    masked: maskedMatch ? maskedMatch[0] : "****",
  };
}

const HISTORY_FILTERS: Array<{
  key: WithdrawalHistoryStatusFilter;
  label: string;
}> = [
  { key: "all", label: "All Requests" },
  { key: "processing", label: "Processing" },
  { key: "paid", label: "Paid" },
  { key: "failed", label: "Failed" },
];

// UI: SELLER EARNINGS & WITHDRAWALS — Available/pending balance cards and Request Withdrawal form (/seller/withdrawals)
export function SellerWithdrawalsClient({
  financials,
  bankAvailable = true,
  activeBankSummary,
  activeBankDetails = null,
  historyAvailable = true,
  withdrawals,
  totalHistoryCount,
  historyPage = 1,
  historyPageSize = 25,
  historyStatusFilter = "all",
}: SellerWithdrawalsClientProps) {
  const router = useRouter();
  const inFlightRef = useRef(false);
  const triggerBtnRef = useRef<HTMLButtonElement | null>(null);
  const amountInputRef = useRef<HTMLInputElement | null>(null);

  const [dialogStep, setDialogStep] = useState<"closed" | "amount" | "confirm">(
    "closed"
  );
  const [amountInput, setAmountInput] = useState("");
  const [dialogError, setDialogError] = useState<string | null>(null);
  const [pendingIntent, setPendingIntent] =
    useState<PendingWithdrawalIntent | null>(null);

  const storedIntentRaw = useSyncExternalStore(
    subscribeStoredIntent,
    readStoredIntentRaw,
    () => null
  );
  const unconfirmedIntent = parseStoredIntent(storedIntentRaw);

  const [busy, setBusy] = useState(false);
  const [feedback, setFeedback] = useState<{
    type: "success" | "error";
    text: string;
  } | null>(null);

  // Focus amount input when dialog opens; close on Escape when not submitting
  useEffect(() => {
    if (dialogStep === "amount") {
      amountInputRef.current?.focus();
    }
    if (dialogStep === "closed" || busy) return;
    function onKeyDown(e: KeyboardEvent) {
      if (e.key === "Escape") {
        setDialogStep("closed");
        setDialogError(null);
        triggerBtnRef.current?.focus();
      }
    }
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [dialogStep, busy]);

  const finAvailable = financials.available;
  const availSen = finAvailable ? financials.availableForPayoutSen : 0;
  const canInitiate =
    finAvailable &&
    bankAvailable &&
    Boolean(activeBankSummary) &&
    availSen >= MIN_WITHDRAWAL_SEN &&
    !busy &&
    !unconfirmedIntent;

  let disabledReason: string | null = null;
  if (busy) {
    disabledReason = "Withdrawal submission in progress.";
  } else if (unconfirmedIntent) {
    disabledReason =
      "A previous withdrawal submission could not be confirmed yet. Check its status above before starting a new request.";
  } else if (!finAvailable) {
    disabledReason =
      financials.unavailableReason ||
      "Verified financial information is temporarily unavailable.";
  } else if (!bankAvailable) {
    disabledReason =
      "Payout bank account information is temporarily unavailable.";
  } else if (!activeBankSummary) {
    disabledReason =
      "Register an active validated Malaysian payout bank account before withdrawing.";
  } else if (availSen < MIN_WITHDRAWAL_SEN) {
    disabledReason = `Minimum withdrawal is ${formatCurrencySen(MIN_WITHDRAWAL_SEN)}.`;
  }

  function openWithdrawDialog() {
    if (!canInitiate) return;
    setFeedback(null);
    setDialogError(null);
    setDialogStep("amount");
  }

  function closeDialogs() {
    if (busy) return;
    setDialogStep("closed");
    setDialogError(null);
    triggerBtnRef.current?.focus();
  }

  function handleWithdrawAll() {
    const formatted = (availSen / 100).toFixed(2);
    setAmountInput(formatted);
    setDialogError(null);
    const check = validateWithdrawalAmountInput(
      formatted,
      availSen,
      MIN_WITHDRAWAL_SEN
    );
    if (!check.ok) {
      setDialogError(check.error);
    }
  }

  function handleContinueToConfirm() {
    setDialogError(null);
    if (!finAvailable) {
      setDialogError(
        "Financial summary is unavailable. Refresh the page and try again."
      );
      return;
    }
    if (!bankAvailable || !activeBankSummary) {
      setDialogError(
        "Register an active validated payout bank account first."
      );
      return;
    }
    if (unconfirmedIntent) {
      setDialogError(
        "A previous withdrawal outcome is still unconfirmed. Check its status before initiating another request."
      );
      return;
    }
    const check = validateWithdrawalAmountInput(
      amountInput,
      availSen,
      MIN_WITHDRAWAL_SEN
    );
    if (!check.ok) {
      setDialogError(check.error);
      return;
    }

    // Preserve an existing intent key if amount & destination match; otherwise create one
    setPendingIntent((prev) => {
      if (
        prev &&
        prev.amountSen === check.sen &&
        prev.destination === activeBankSummary
      ) {
        return prev;
      }
      return {
        key: createWithdrawalIntentKey(),
        amountSen: check.sen,
        destination: activeBankSummary,
      };
    });
    setDialogStep("confirm");
  }

  async function submitIntent(intent: PendingWithdrawalIntent) {
    if (inFlightRef.current) return;
    inFlightRef.current = true;
    setBusy(true);
    setFeedback(null);
    setDialogError(null);
    writeStoredIntent(intent);

    try {
      const res = await requestSellerWithdrawalAction({
        amountSen: intent.amountSen,
        idempotencyKey: intent.key,
        expectedBankSummary: intent.destination,
      });

      setDialogStep("closed");
      if (res.status !== "unconfirmed") {
        writeStoredIntent(null);
        setPendingIntent(null);
      }

      setFeedback({
        type: res.ok && res.status === "paid" ? "success" : "error",
        text: res.message,
      });

      if (res.ok && res.status === "paid") {
        setAmountInput("");
      }

      router.refresh();
    } catch {
      setDialogStep("closed");
      writeStoredIntent(intent);
      setFeedback({
        type: "error",
        text: "Network or server connection was interrupted. Your withdrawal may already have been recorded — click Check Pending Request Status above or refresh your history before submitting again.",
      });
    } finally {
      inFlightRef.current = false;
      setBusy(false);
    }
  }

  const destinationChangedInModal =
    dialogStep === "confirm" &&
    pendingIntent !== null &&
    activeBankSummary !== pendingIntent.destination;

  const parsedPreview = amountInput.trim()
    ? parseWithdrawalAmountToSen(amountInput)
    : null;
  const previewRemainingSen =
    parsedPreview && parsedPreview.ok && parsedPreview.sen <= availSen
      ? Math.max(0, availSen - parsedPreview.sen)
      : null;

  const bankDisplay = parseBankDisplay(activeBankSummary, activeBankDetails);

  const effectiveTotalHistory =
    typeof totalHistoryCount === "number"
      ? totalHistoryCount
      : withdrawals.length;
  const totalPages = Math.max(
    1,
    Math.ceil(effectiveTotalHistory / historyPageSize)
  );
  const startItem =
    effectiveTotalHistory === 0
      ? 0
      : (historyPage - 1) * historyPageSize + 1;
  const endItem = Math.min(
    historyPage * historyPageSize,
    effectiveTotalHistory
  );

  const totalAdjustedEarningsSen = finAvailable
    ? financials.outstandingEarningsSen + financials.totalPaidOutSen
    : null;

  return (
    <div className="space-y-4">
      {/* Alert: Financial Summary Unavailable */}
      {!finAvailable ? (
        <div
          role="alert"
          className="flex flex-wrap items-center justify-between gap-3 rounded-[18px] border border-[#F9C6C2] bg-[#FEF2F2] px-4 py-3.5 text-[13px] text-[#B42318]"
        >
          <span className="inline-flex items-center gap-2 font-medium">
            <AlertCircle className="h-4 w-4 shrink-0" aria-hidden="true" />
            <span>
              {financials.unavailableReason ||
                "Financial summary is temporarily unavailable."}{" "}
              Withdrawals are disabled until verified balances load.
            </span>
          </span>
          <button
            type="button"
            onClick={() => router.refresh()}
            className="bu-press inline-flex h-8 cursor-pointer items-center gap-1.5 rounded-xl border border-[#F9C6C2] bg-white px-3 text-[12.5px] font-semibold text-[#B42318] hover:bg-[#FFF5F5]"
          >
            <RefreshCw className="h-3.5 w-3.5" aria-hidden="true" />
            <span>Retry</span>
          </button>
        </div>
      ) : null}

      {/* Alert: Unconfirmed Prior Withdrawal Intent */}
      {unconfirmedIntent ? (
        <div
          role="alert"
          className="flex flex-wrap items-center justify-between gap-3 rounded-[18px] border border-[#FCD9BD] bg-[#FEF3E6] px-4 py-3.5 text-[13px] text-[#B54708]"
        >
          <div>
            <p className="font-semibold">
              Previous withdrawal status unconfirmed (
              {formatCurrencySen(unconfirmedIntent.amountSen)} to{" "}
              {unconfirmedIntent.destination})
            </p>
            <p className="mt-0.5 text-[12.5px]">
              Do not start a separate withdrawal until this request&apos;s
              status is confirmed using the same reference key.
            </p>
          </div>
          <button
            type="button"
            disabled={busy}
            onClick={() => submitIntent(unconfirmedIntent)}
            className="bu-press inline-flex h-9 cursor-pointer items-center gap-1.5 rounded-xl bg-[#4E2A84] px-3.5 text-[12.5px] font-semibold text-white hover:bg-[#381C63] disabled:opacity-50"
          >
            {busy ? (
              <Loader2
                className="h-3.5 w-3.5 animate-spin"
                aria-hidden="true"
              />
            ) : (
              <RefreshCw className="h-3.5 w-3.5" aria-hidden="true" />
            )}
            <span>Check Pending Request Status</span>
          </button>
        </div>
      ) : null}

      {/* Action Feedback Banner */}
      {feedback ? (
        <div
          role={feedback.type === "success" ? "status" : "alert"}
          className={`flex items-center justify-between gap-3 rounded-[16px] border px-4 py-3 text-[13px] font-semibold ${
            feedback.type === "success"
              ? "border-[#A6F4C5] bg-[#ECFDF3] text-[#027A48]"
              : "border-[#F9C6C2] bg-[#FEF2F2] text-[#B42318]"
          }`}
        >
          <span className="flex items-center gap-2">
            {feedback.type === "success" ? (
              <CheckCircle2 className="h-4 w-4 shrink-0" aria-hidden="true" />
            ) : (
              <AlertCircle className="h-4 w-4 shrink-0" aria-hidden="true" />
            )}
            <span>{feedback.text}</span>
          </span>
          <button
            type="button"
            aria-label="Dismiss notification"
            onClick={() => setFeedback(null)}
            className="rounded-lg p-1 opacity-75 hover:opacity-100"
          >
            <X className="h-4 w-4" aria-hidden="true" />
          </button>
        </div>
      ) : null}

      {/* ROW 1: Compact Available for Withdrawal + Payout Destination (R09 Revised) */}
      <div className="grid grid-cols-1 items-start gap-4 lg:grid-cols-12">
        {/* Hero Card: Available for Withdrawal */}
        <section
          aria-labelledby="available-withdrawal-heading"
          className="rounded-[20px] bg-[#4E2A84] p-5 text-white shadow-[0_8px_24px_rgba(78,42,132,0.22)] sm:p-6 lg:col-span-7"
        >
          <div className="flex items-start gap-3.5">
            <div className="flex h-11 w-11 shrink-0 items-center justify-center rounded-xl bg-white/15 text-white">
              <Wallet className="h-5 w-5" strokeWidth={1.9} aria-hidden="true" />
            </div>
            <div className="min-w-0 flex-1">
              <h2
                id="available-withdrawal-heading"
                className="text-[13.5px] font-medium text-white/85"
              >
                Available for Withdrawal
              </h2>
              <p className="tabular-price mt-1 text-[34px] font-bold leading-[1.1] tracking-[-0.03em] sm:text-[38px]">
                {finAvailable ? formatCurrencySen(availSen) : "Unavailable"}
              </p>
              <p className="mt-1.5 text-[12.5px] text-white/80">
                Minimum {formatCurrencySen(MIN_WITHDRAWAL_SEN)} ·{" "}
                {WITHDRAWAL_FEE_SEN === 0
                  ? "No withdrawal fee"
                  : `Fee ${formatCurrencySen(WITHDRAWAL_FEE_SEN)}`}
              </p>
            </div>
          </div>

          <div className="mt-5 flex flex-wrap items-center gap-3">
            <button
              ref={triggerBtnRef}
              type="button"
              disabled={!canInitiate}
              onClick={openWithdrawDialog}
              className="bu-press inline-flex h-10 cursor-pointer items-center gap-1.5 rounded-xl bg-white px-4 text-[13.5px] font-semibold text-[#4E2A84] shadow-[0_2px_8px_rgba(20,18,26,0.12)] transition-colors hover:bg-[#F5F0FC] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-white disabled:cursor-not-allowed disabled:opacity-50"
            >
              <ArrowUpRight className="h-4 w-4" aria-hidden="true" />
              <span>Withdraw Funds</span>
            </button>

            {disabledReason ? (
              <p className="text-[12px] text-white/85">{disabledReason}</p>
            ) : null}
          </div>
        </section>

        {/* Compact Supporting Card: Payout Destination */}
        <section
          aria-labelledby="payout-destination-heading"
          className="rounded-[20px] border border-[#E2E0EB] bg-white p-5 shadow-[0_2px_8px_rgba(20,18,26,0.04)] lg:col-span-5"
        >
          <div className="flex items-start gap-3">
            <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-[#EDE5F6] text-[#4E2A84]">
              <Landmark
                className="h-5 w-5"
                strokeWidth={1.9}
                aria-hidden="true"
              />
            </div>
            <div className="min-w-0 flex-1">
              <h2
                id="payout-destination-heading"
                className="text-[13px] font-semibold text-[#4A4656]"
              >
                Payout Destination
              </h2>

              {!bankAvailable ? (
                <div className="mt-1.5">
                  <p className="text-[15px] font-bold text-[#14121A]">
                    Bank account unavailable
                  </p>
                  <p className="mt-0.5 text-[12px] text-[#6B6779]">
                    Refresh to verify your payout destination.
                  </p>
                </div>
              ) : bankDisplay ? (
                <div className="mt-1">
                  <p className="truncate text-[18px] font-bold leading-snug text-[#14121A]">
                    {bankDisplay.bankName}
                  </p>
                  <p className="tabular-price mt-0.5 font-mono text-[13px] font-medium text-[#4A4656]">
                    {bankDisplay.masked}
                  </p>
                  <p className="mt-1.5 inline-flex items-center gap-1 text-[12px] font-semibold text-[#027A48]">
                    <CheckCircle2 className="h-3.5 w-3.5" aria-hidden="true" />
                    <span>Account Details Validated</span>
                  </p>
                </div>
              ) : (
                <div className="mt-1.5">
                  <p className="text-[15px] font-bold text-[#14121A]">
                    No active bank account
                  </p>
                  <p className="mt-0.5 text-[12px] text-[#6B6779]">
                    Register a Malaysian bank account to withdraw.
                  </p>
                </div>
              )}
            </div>
          </div>

          <div className="mt-4 border-t border-[#F0EEF3] pt-3">
            <Link
              href="/seller/bank"
              className="inline-flex items-center gap-1.5 text-[13px] font-semibold text-[#4E2A84] transition-colors hover:text-[#381C63] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#4E2A84]"
            >
              <span>
                {bankAvailable && !bankDisplay
                  ? "Register Bank Account"
                  : "Manage Bank Account"}
              </span>
              <ArrowRight className="h-3.5 w-3.5" aria-hidden="true" />
            </Link>
          </div>
        </section>
      </div>

      {/* ROW 2: Primary Earnings Status (3 Equally Prominent Cards) */}
      <section aria-labelledby="earnings-status-heading">
        <h2
          id="earnings-status-heading"
          className="mb-3 text-[16px] font-semibold tracking-[-0.015em] text-[#14121A]"
        >
          Earnings Status
        </h2>
        <div className="grid grid-cols-1 gap-3.5 md:grid-cols-3">
          {/* Pending Settlement */}
          <div className="rounded-[18px] border border-[#F5E4CC] bg-[#FFFBF5] p-4 sm:p-5">
            <div className="flex items-start gap-3">
              <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-[#FEF3E6] text-[#B54708]">
                <Clock className="h-4 w-4" aria-hidden="true" />
              </div>
              <div className="min-w-0">
                <p className="text-[13px] font-semibold text-[#4A4656]">
                  Pending Settlement
                </p>
                <p className="tabular-price mt-1 text-[24px] font-bold leading-tight tracking-[-0.02em] text-[#14121A]">
                  {finAvailable
                    ? formatCurrencySen(financials.pendingSettlementSen)
                    : "Unavailable"}
                </p>
                <p className="mt-1 text-[12px] text-[#5B5668]">
                  Awaiting order fulfilment or confirmation.
                </p>
              </div>
            </div>
          </div>

          {/* Buyer Protection Reserve */}
          <div className="rounded-[18px] border border-[#D4E6FA] bg-[#F7FBFF] p-4 sm:p-5">
            <div className="flex items-start gap-3">
              <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-[#E4F0FC] text-[#1D70B8]">
                <ShieldCheck className="h-4 w-4" aria-hidden="true" />
              </div>
              <div className="min-w-0">
                <p className="text-[13px] font-semibold text-[#4A4656]">
                  Buyer Protection Reserve
                </p>
                <p className="tabular-price mt-1 text-[24px] font-bold leading-tight tracking-[-0.02em] text-[#14121A]">
                  {finAvailable
                    ? formatCurrencySen(financials.protectionReserveSen)
                    : "Unavailable"}
                </p>
                <p className="mt-1 text-[12px] text-[#5B5668]">
                  Held until each order&apos;s protection deadline.
                </p>
              </div>
            </div>
          </div>

          {/* Frozen Earnings */}
          <div className="rounded-[18px] border border-[#F6D6D3] bg-[#FFF9F9] p-4 sm:p-5">
            <div className="flex items-start gap-3">
              <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-[#FEF2F2] text-[#B42318]">
                <Lock className="h-4 w-4" aria-hidden="true" />
              </div>
              <div className="min-w-0">
                <p className="text-[13px] font-semibold text-[#4A4656]">
                  Frozen Earnings
                </p>
                <p className="tabular-price mt-1 text-[24px] font-bold leading-tight tracking-[-0.02em] text-[#14121A]">
                  {finAvailable
                    ? formatCurrencySen(financials.frozenDisputeSen)
                    : "Unavailable"}
                </p>
                <p className="mt-1 text-[12px] text-[#5B5668]">
                  Held until final dispute or refund settlement.
                </p>
              </div>
            </div>
          </div>
        </div>
      </section>

      {/* ROW 3: Secondary Financial Summary (One Compact Grouped Card) */}
      <section
        aria-label="Secondary financial summary"
        className="rounded-[18px] border border-[#E2E0EB] bg-white p-4 shadow-[0_2px_8px_rgba(20,18,26,0.04)] sm:px-5"
      >
        <div className="grid grid-cols-2 gap-4 lg:grid-cols-4 lg:divide-x lg:divide-[#F0EEF3]">
          <div className="lg:pr-4">
            <p className="text-[12px] font-medium text-[#6B6779]">
              Reserved Withdrawals
            </p>
            <p className="tabular-price mt-1 text-[18px] font-bold text-[#14121A]">
              {finAvailable
                ? formatCurrencySen(financials.reservedWithdrawalsSen)
                : "Unavailable"}
            </p>
          </div>

          <div className="lg:px-4">
            <p className="text-[12px] font-medium text-[#6B6779]">
              Total Paid Out (Simulated)
            </p>
            <p className="tabular-price mt-1 text-[18px] font-bold text-[#14121A]">
              {finAvailable
                ? formatCurrencySen(financials.totalPaidOutSen)
                : "Unavailable"}
            </p>
          </div>

          <div className="lg:px-4">
            <p className="text-[12px] font-medium text-[#6B6779]">
              Outstanding Earnings
            </p>
            <p className="tabular-price mt-1 text-[18px] font-bold text-[#14121A]">
              {finAvailable
                ? formatCurrencySen(financials.outstandingEarningsSen)
                : "Unavailable"}
            </p>
          </div>

          <div className="lg:pl-4">
            <p className="text-[12px] font-medium text-[#6B6779]">
              Total Adjusted Seller Earnings
            </p>
            <p className="tabular-price mt-1 text-[18px] font-bold text-[#4E2A84]">
              {totalAdjustedEarningsSen !== null
                ? formatCurrencySen(totalAdjustedEarningsSen)
                : "Unavailable"}
            </p>
          </div>
        </div>
      </section>

      {/* ROW 4: Next Protection Release (Compact Horizontal Panel) */}
      <section
        aria-label="Next protection release"
        className="flex flex-wrap items-center justify-between gap-3 rounded-[18px] border border-[#E2D8F2] bg-[#F7F4FC] px-5 py-3.5"
      >
        <div className="flex items-center gap-3">
          <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-white text-[#4E2A84] shadow-xs">
            <CalendarClock className="h-4 w-4" aria-hidden="true" />
          </div>
          <div>
            <p className="text-[13.5px] font-semibold text-[#14121A]">
              Next Protection Release
            </p>
            <p className="text-[12.5px] text-[#4A4656]">
              {!finAvailable
                ? "Release schedule temporarily unavailable."
                : financials.nextProtectionReleaseAt
                  ? `${formatMytDateTime(financials.nextProtectionReleaseAt)} · Releases to available balance (manual withdrawal required)`
                  : financials.protectionDeadlineUnavailable ||
                      financials.protectionReserveSen > 0
                    ? "Protected earnings held · release timestamp unavailable."
                    : "No scheduled protection release at this time."}
            </p>
          </div>
        </div>

        <p className="tabular-price text-[20px] font-bold text-[#4E2A84]">
          {!finAvailable
            ? "Unavailable"
            : financials.nextProtectionReleaseAt
              ? formatCurrencySen(financials.nextProtectionReleaseAmountSen)
              : "—"}
        </p>
      </section>

      {/* ROW 5: Withdrawal History (Full Width with Status Filters & 25-per-page Pagination) */}
      <section
        aria-labelledby="withdrawal-history-heading"
        className="overflow-hidden rounded-[18px] border border-[#E2E0EB] bg-white shadow-[0_2px_8px_rgba(20,18,26,0.04)]"
      >
        <div className="flex flex-col gap-3 border-b border-[#F0EEF3] px-5 py-4 sm:flex-row sm:items-center sm:justify-between">
          <h2
            id="withdrawal-history-heading"
            className="text-[16px] font-semibold text-[#14121A]"
          >
            Withdrawal History
          </h2>
          <span className="tabular-price text-[12.5px] font-medium text-[#6B6779]">
            {historyAvailable
              ? `${effectiveTotalHistory} ${effectiveTotalHistory === 1 ? "request" : "requests"}`
              : "Unavailable"}
          </span>
        </div>

        {/* Status Filter Pills (applied to full authorized dataset via URL params) */}
        <div
          role="navigation"
          aria-label="Filter withdrawal history by status"
          className="flex flex-wrap items-center gap-2 border-b border-[#F0EEF3] px-5 py-3"
        >
          {HISTORY_FILTERS.map((f) => {
            const active = historyStatusFilter === f.key;
            return (
              <Link
                key={f.key}
                href={buildHistoryHref(f.key, 1)}
                aria-current={active ? "page" : undefined}
                className={`bu-press inline-flex h-8 items-center rounded-full px-3.5 text-[12.5px] font-semibold transition-colors ${
                  active
                    ? "bg-[#4E2A84] text-white shadow-[0_2px_8px_rgba(78,42,132,0.2)]"
                    : "bg-[#F0EEF3] text-[#4A4656] hover:bg-[#E7E3EF] hover:text-[#14121A]"
                }`}
              >
                {f.label}
              </Link>
            );
          })}
        </div>

        {!historyAvailable ? (
          <div className="flex flex-col items-center gap-2.5 px-5 py-10 text-center">
            <p className="text-[13.5px] font-semibold text-[#B42318]">
              Withdrawal history is temporarily unavailable.
            </p>
            <button
              type="button"
              onClick={() => router.refresh()}
              className="bu-press inline-flex h-9 cursor-pointer items-center gap-1.5 rounded-xl border border-[#E2E0EB] bg-white px-3.5 text-[12.5px] font-semibold text-[#14121A] hover:border-[#4E2A84]"
            >
              <RefreshCw className="h-3.5 w-3.5" aria-hidden="true" />
              <span>Retry</span>
            </button>
          </div>
        ) : withdrawals.length === 0 ? (
          <div className="px-5 py-10 text-center">
            <p className="text-[13.5px] font-semibold text-[#14121A]">
              {historyStatusFilter === "all"
                ? "No withdrawals yet"
                : `No ${historyStatusFilter} withdrawal requests`}
            </p>
            <p className="mt-1 text-[12.5px] text-[#6B6779]">
              {historyStatusFilter === "all"
                ? "You can request a withdrawal when eligible earnings reach RM 2.00."
                : "Try selecting All Requests to view your complete payout history."}
            </p>
          </div>
        ) : (
          <>
            <div className="overflow-x-auto">
              <table className="w-full min-w-[760px] text-left text-[13px]">
                <thead className="border-b border-[#F0EEF3] bg-[#FAF9FC] text-[11px] font-semibold uppercase tracking-[0.04em] text-[#6B6779]">
                  <tr>
                    <th className="px-5 py-3">Reference</th>
                    <th className="px-4 py-3">Amount</th>
                    <th className="px-4 py-3">Destination</th>
                    <th className="px-4 py-3">Requested (MYT)</th>
                    <th className="px-4 py-3">Completed (MYT)</th>
                    <th className="px-5 py-3 text-right">Status</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[#F0EEF3]">
                  {withdrawals.map((w) => {
                    const pill = getWithdrawalStatusPill(w.status);
                    return (
                      <tr key={w.id} className="hover:bg-[#FAF9FC]">
                        <td className="px-5 py-3.5">
                          <span className="block font-mono text-[13px] font-bold text-[#4E2A84]">
                            {w.withdrawalCode}
                          </span>
                          <span className="mt-0.5 block font-mono text-[11px] text-[#6B6779]">
                            Ref: {w.transferRef || "—"}
                          </span>
                        </td>
                        <td className="tabular-price px-4 py-3.5 font-bold text-[#14121A]">
                          {formatCurrencySen(w.amountSen)}
                        </td>
                        <td className="px-4 py-3.5 text-[#4A4656]">
                          {w.maskedBankSummary}
                        </td>
                        <td className="tabular-price px-4 py-3.5 text-[12.5px] text-[#4A4656]">
                          {formatMytDateTime(w.createdAt)}
                        </td>
                        <td className="tabular-price px-4 py-3.5 text-[12.5px] text-[#4A4656]">
                          {w.completedAt
                            ? formatMytDateTime(w.completedAt)
                            : "—"}
                        </td>
                        <td className="px-5 py-3.5 text-right">
                          <span
                            className={`inline-flex items-center rounded-full border px-2.5 py-0.5 text-[11.5px] font-semibold ${pill.className}`}
                          >
                            {pill.label}
                          </span>
                          {w.failureReason ? (
                            <span className="mt-1 block text-[11px] font-normal text-[#B42318]">
                              {w.failureReason}
                            </span>
                          ) : null}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>

            {/* Pagination Footer (25 per page) */}
            <div className="flex flex-wrap items-center justify-between gap-3 border-t border-[#F0EEF3] px-5 py-3.5 text-[12.5px] text-[#6B6779]">
              <span className="tabular-price">
                Showing {startItem}&ndash;{endItem} of {effectiveTotalHistory}{" "}
                {effectiveTotalHistory === 1 ? "request" : "requests"}
              </span>
              {totalPages > 1 ? (
                <div className="flex items-center gap-2">
                  {historyPage > 1 ? (
                    <Link
                      href={buildHistoryHref(
                        historyStatusFilter,
                        historyPage - 1
                      )}
                      className="inline-flex h-8 items-center gap-1 rounded-xl border border-[#E2E0EB] bg-white px-2.5 font-semibold text-[#4A4656] hover:border-[#4E2A84] hover:text-[#4E2A84]"
                    >
                      <ChevronLeft className="h-3.5 w-3.5" aria-hidden="true" />
                      <span>Previous</span>
                    </Link>
                  ) : null}
                  <span className="tabular-price font-medium text-[#14121A]">
                    Page {historyPage} of {totalPages}
                  </span>
                  {historyPage < totalPages ? (
                    <Link
                      href={buildHistoryHref(
                        historyStatusFilter,
                        historyPage + 1
                      )}
                      className="inline-flex h-8 items-center gap-1 rounded-xl border border-[#E2E0EB] bg-white px-2.5 font-semibold text-[#4A4656] hover:border-[#4E2A84] hover:text-[#4E2A84]"
                    >
                      <span>Next</span>
                      <ChevronRight
                        className="h-3.5 w-3.5"
                        aria-hidden="true"
                      />
                    </Link>
                  ) : null}
                </div>
              ) : null}
            </div>
          </>
        )}
      </section>

      {/* STEP 1 DIALOG: Withdraw Funds Amount Entry (R09 Revised) */}
      {dialogStep === "amount" ? (
        <div
          role="dialog"
          aria-modal="true"
          aria-labelledby="withdraw-funds-dialog-title"
          className="fixed inset-0 z-50 flex items-center justify-center bg-[#14121A]/45 p-4"
          onClick={closeDialogs}
        >
          <div
            className="w-full max-w-md rounded-[20px] border border-[#E2E0EB] bg-white p-6 shadow-[0_20px_60px_rgba(20,18,26,0.22)]"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-center justify-between gap-2">
              <h2
                id="withdraw-funds-dialog-title"
                className="text-[19px] font-bold tracking-[-0.015em] text-[#14121A]"
              >
                Withdraw Funds
              </h2>
              <button
                type="button"
                aria-label="Close dialog"
                onClick={closeDialogs}
                className="flex h-8 w-8 cursor-pointer items-center justify-center rounded-lg text-[#6B6779] hover:bg-[#F0EEF3] hover:text-[#14121A]"
              >
                <X className="h-4 w-4" aria-hidden="true" />
              </button>
            </div>

            {/* Available Balance Box */}
            <div className="mt-4 flex items-center gap-3 rounded-2xl bg-[#F3EDF9] px-4 py-3.5">
              <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-white text-[#4E2A84] shadow-xs">
                <Wallet className="h-5 w-5" aria-hidden="true" />
              </div>
              <div>
                <p className="text-[12px] font-medium text-[#4A4656]">
                  Available Balance
                </p>
                <p className="tabular-price text-[24px] font-bold leading-tight text-[#4E2A84]">
                  {formatCurrencySen(availSen)}
                </p>
              </div>
            </div>

            {/* Withdrawal Amount Input + Withdraw All */}
            <div className="mt-4">
              <label
                htmlFor="dialog-withdraw-amount"
                className="block text-[13px] font-semibold text-[#14121A]"
              >
                Withdrawal Amount (RM)
              </label>
              <div className="mt-1.5 flex items-center rounded-xl border border-[#DFDCE8] bg-white px-3 focus-within:border-[#4E2A84]">
                <span className="select-none text-[14px] font-semibold text-[#6B6779]">
                  RM
                </span>
                <input
                  ref={amountInputRef}
                  id="dialog-withdraw-amount"
                  type="text"
                  inputMode="decimal"
                  value={amountInput}
                  onChange={(e) => {
                    setAmountInput(e.target.value);
                    setDialogError(null);
                  }}
                  placeholder="0.00"
                  className="tabular-price h-11 min-w-0 flex-1 bg-transparent px-2 text-[15px] font-semibold text-[#14121A] placeholder:text-[#9B96A8] focus:outline-none"
                />
                <button
                  type="button"
                  onClick={handleWithdrawAll}
                  className="shrink-0 cursor-pointer rounded-lg px-2 py-1 text-[12.5px] font-semibold text-[#4E2A84] hover:bg-[#F3EDF9]"
                >
                  Withdraw All
                </button>
              </div>
              <p className="mt-1.5 text-[12px] text-[#6B6779]">
                Minimum withdrawal: {formatCurrencySen(MIN_WITHDRAWAL_SEN)}
              </p>
            </div>

            {/* Summary Rows */}
            <dl className="mt-4 space-y-2 border-t border-[#F0EEF3] pt-3.5 text-[13px]">
              <div className="flex items-start justify-between gap-3">
                <dt className="text-[#4A4656]">Payout Destination</dt>
                <dd className="text-right font-semibold text-[#14121A]">
                  {activeBankSummary || "No active account"}
                </dd>
              </div>
              <div className="flex items-center justify-between gap-3">
                <dt className="text-[#4A4656]">Withdrawal Fee</dt>
                <dd className="tabular-price font-semibold text-[#14121A]">
                  {formatCurrencySen(WITHDRAWAL_FEE_SEN)}
                </dd>
              </div>
              {previewRemainingSen !== null ? (
                <div className="flex items-center justify-between gap-3">
                  <dt className="text-[#4A4656]">
                    Estimated Remaining Balance
                  </dt>
                  <dd className="tabular-price font-semibold text-[#14121A]">
                    {formatCurrencySen(previewRemainingSen)}
                  </dd>
                </div>
              ) : null}
            </dl>

            {/* Simulation Disclosure */}
            <p className="mt-4 flex items-center gap-2 rounded-xl bg-[#F3EDF9] px-3 py-2.5 text-[12px] text-[#4A4656]">
              <Info
                className="h-4 w-4 shrink-0 text-[#4E2A84]"
                aria-hidden="true"
              />
              <span>
                Withdrawals are simulated. No real bank transfer occurs.
              </span>
            </p>

            {dialogError ? (
              <p
                role="alert"
                className="mt-3 flex items-center gap-1.5 text-[12.5px] font-semibold text-[#B42318]"
              >
                <AlertCircle className="h-4 w-4 shrink-0" aria-hidden="true" />
                <span>{dialogError}</span>
              </p>
            ) : null}

            <div className="mt-5 flex justify-end gap-2.5">
              <button
                type="button"
                onClick={closeDialogs}
                className="h-10 cursor-pointer rounded-xl border border-[#E2E0EB] bg-white px-4 text-[13px] font-semibold text-[#14121A] hover:bg-[#F7F7F9]"
              >
                Cancel
              </button>
              <button
                type="button"
                onClick={handleContinueToConfirm}
                className="bu-press h-10 cursor-pointer rounded-xl bg-[#4E2A84] px-5 text-[13px] font-semibold text-white hover:bg-[#381C63]"
              >
                Continue
              </button>
            </div>
          </div>
        </div>
      ) : null}

      {/* STEP 2 DIALOG: Mandatory Final Withdrawal Confirmation (SH07-A preserved) */}
      {dialogStep === "confirm" && pendingIntent ? (
        <div
          role="dialog"
          aria-modal="true"
          aria-labelledby="confirm-wdr-title"
          className="fixed inset-0 z-50 flex items-center justify-center bg-[#14121A]/45 p-4"
        >
          <div className="w-full max-w-md rounded-[20px] border border-[#E2E0EB] bg-white p-6 shadow-[0_20px_60px_rgba(20,18,26,0.22)]">
            <div className="flex items-start justify-between gap-2">
              <h2
                id="confirm-wdr-title"
                className="text-[17px] font-bold text-[#14121A]"
              >
                Confirm Simulated Withdrawal
              </h2>
              <button
                type="button"
                aria-label="Close confirmation"
                disabled={busy}
                onClick={closeDialogs}
                className="rounded-lg p-1 text-[#6B6779] hover:bg-[#F0EEF3] disabled:opacity-40"
              >
                <X className="h-4 w-4" aria-hidden="true" />
              </button>
            </div>

            <dl className="mt-3.5 space-y-2 rounded-xl bg-[#FAF9FC] p-3.5 text-[13px]">
              <div className="flex justify-between gap-2">
                <dt className="text-[#6B6779]">Destination</dt>
                <dd className="text-right font-semibold text-[#14121A]">
                  {pendingIntent.destination}
                </dd>
              </div>
              <div className="flex justify-between">
                <dt className="text-[#6B6779]">Withdrawal Amount</dt>
                <dd className="tabular-price font-bold text-[#4E2A84]">
                  {formatCurrencySen(pendingIntent.amountSen)}
                </dd>
              </div>
              <div className="flex justify-between">
                <dt className="text-[#6B6779]">Fee (Simulated)</dt>
                <dd className="tabular-price font-semibold text-[#027A48]">
                  {formatCurrencySen(WITHDRAWAL_FEE_SEN)}
                </dd>
              </div>
              <div className="flex justify-between border-t border-[#ECEAF3] pt-2">
                <dt className="text-[#6B6779]">Estimated Remaining Balance</dt>
                <dd className="tabular-price font-semibold text-[#14121A]">
                  {formatCurrencySen(
                    Math.max(0, availSen - pendingIntent.amountSen)
                  )}
                </dd>
              </div>
            </dl>

            {destinationChangedInModal ? (
              <p
                role="alert"
                className="mt-2.5 text-[12.5px] font-semibold text-[#B42318]"
              >
                Your active payout bank account changed. Close this dialog and
                confirm again with your updated bank destination.
              </p>
            ) : null}

            <p className="mt-2.5 text-[11.5px] text-[#6B6779]">
              FYP Simulation Disclosure: Disbursed automatically through the
              simulated Malaysian bank provider. No real money transfer occurs.
            </p>

            <div className="mt-5 flex justify-end gap-2">
              <button
                type="button"
                disabled={busy}
                onClick={() => setDialogStep("amount")}
                className="h-10 cursor-pointer rounded-xl border border-[#E2E0EB] bg-white px-4 text-[13px] font-semibold text-[#14121A] hover:bg-[#F7F7F9] disabled:opacity-50"
              >
                Back
              </button>
              <button
                type="button"
                disabled={busy || destinationChangedInModal}
                onClick={() => submitIntent(pendingIntent)}
                className="bu-press inline-flex h-10 cursor-pointer items-center gap-1.5 rounded-xl bg-[#4E2A84] px-4 text-[13px] font-semibold text-white hover:bg-[#381C63] disabled:opacity-50"
              >
                {busy ? (
                  <Loader2
                    className="h-4 w-4 animate-spin"
                    aria-hidden="true"
                  />
                ) : null}
                <span>Confirm &amp; Withdraw</span>
              </button>
            </div>
          </div>
        </div>
      ) : null}
    </div>
  );
}
