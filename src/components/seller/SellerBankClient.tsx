"use client";

import { useEffect, useRef, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import {
  AlertCircle,
  AlertTriangle,
  CheckCircle2,
  ChevronRight,
  EyeOff,
  Landmark,
  Loader2,
  Lock,
  Pencil,
  Plus,
  RefreshCw,
  Shield,
  ShieldCheck,
  Trash2,
  Wallet,
  X,
} from "lucide-react";
import {
  deactivateSellerBankAccountAction,
  saveSellerBankAccountAction,
} from "@/app/financials/actions";
import {
  MALAYSIAN_BANKS,
  validateBankAccountInput,
} from "@/lib/financials/bank";
import {
  resolveSellerBankViewState,
  type MaskedSellerBankAccount,
} from "@/lib/financials/bank-view";
import { formatMytDateTime } from "@/lib/financials/policy";

export type { MaskedSellerBankAccount };

interface SellerBankClientProps {
  account: MaskedSellerBankAccount | null;
  accountAvailable?: boolean;
}

export function SellerBankClient({
  account,
  accountAvailable = true,
}: SellerBankClientProps) {
  const router = useRouter();
  const inFlightRef = useRef(false);
  const triggerBtnRef = useRef<HTMLButtonElement | null>(null);
  const bankSelectRef = useRef<HTMLSelectElement | null>(null);
  const cancelDeactivateRef = useRef<HTMLButtonElement | null>(null);

  const viewState = resolveSellerBankViewState(account, accountAvailable);
  const isReplaceMode = viewState === "active";

  // Dialog states
  const [formOpen, setFormOpen] = useState(false);
  const [deactivateOpen, setDeactivateOpen] = useState(false);

  // Form fields (full account numbers are kept strictly in component state and cleared on dismiss/success)
  const [bankName, setBankName] = useState<string>(
    account?.bankName || MALAYSIAN_BANKS[0]
  );
  const [holderName, setHolderName] = useState(
    account?.accountHolderName || ""
  );
  const [accountNumber, setAccountNumber] = useState("");
  const [confirmNumber, setConfirmNumber] = useState("");
  const [confirmed, setConfirmed] = useState(false);

  const [busy, setBusy] = useState(false);
  const [pageFeedback, setPageFeedback] = useState<{
    type: "success" | "error";
    text: string;
  } | null>(null);
  const [dialogError, setDialogError] = useState<string | null>(null);
  const [deactivateError, setDeactivateError] = useState<string | null>(null);

  function clearSensitiveFields() {
    setAccountNumber("");
    setConfirmNumber("");
    setConfirmed(false);
  }

  function openFormDialog(trigger?: HTMLButtonElement | null) {
    if (!accountAvailable || busy) return;
    if (trigger) triggerBtnRef.current = trigger;
    setBankName(account?.bankName || MALAYSIAN_BANKS[0]);
    setHolderName(account?.accountHolderName || "");
    clearSensitiveFields();
    setDialogError(null);
    setFormOpen(true);
  }

  function closeFormDialog() {
    if (busy) return;
    setFormOpen(false);
    setDialogError(null);
    clearSensitiveFields();
    window.requestAnimationFrame(() => triggerBtnRef.current?.focus());
  }

  function openDeactivateDialog(trigger?: HTMLButtonElement | null) {
    if (viewState !== "active" || busy) return;
    if (trigger) triggerBtnRef.current = trigger;
    setDeactivateError(null);
    setDeactivateOpen(true);
  }

  function closeDeactivateDialog() {
    if (busy) return;
    setDeactivateOpen(false);
    setDeactivateError(null);
    window.requestAnimationFrame(() => triggerBtnRef.current?.focus());
  }

  // Focus placement & Escape dismissal for dialogs
  useEffect(() => {
    if (!formOpen && !deactivateOpen) return;
    if (formOpen) {
      window.requestAnimationFrame(() => bankSelectRef.current?.focus());
    } else if (deactivateOpen) {
      window.requestAnimationFrame(() => cancelDeactivateRef.current?.focus());
    }

    function onKeyDown(e: KeyboardEvent) {
      if (e.key === "Escape" && !busy) {
        if (formOpen) closeFormDialog();
        else if (deactivateOpen) closeDeactivateDialog();
      }
    }
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [formOpen, deactivateOpen, busy]);

  async function handleSave(e: React.FormEvent) {
    e.preventDefault();
    if (inFlightRef.current || busy) return;

    setDialogError(null);
    if (!confirmed) {
      setDialogError(
        "Please tick the confirmation box before saving your bank details."
      );
      return;
    }

    const clientCheck = validateBankAccountInput({
      bankName,
      accountHolderName: holderName,
      accountNumber,
      confirmAccountNumber: confirmNumber,
    });
    if (!clientCheck.ok) {
      setDialogError(clientCheck.error);
      return;
    }

    inFlightRef.current = true;
    setBusy(true);
    try {
      const res = await saveSellerBankAccountAction({
        bankName,
        accountHolderName: holderName,
        accountNumber,
        confirmAccountNumber: confirmNumber,
      });

      if (res.ok) {
        clearSensitiveFields();
        setFormOpen(false);
        setPageFeedback({ type: "success", text: res.message });
        router.refresh();
      } else {
        setDialogError(res.message);
      }
    } catch {
      setDialogError(
        "Could not confirm whether your bank account was saved due to a network error. We are refreshing your current account status — please check before submitting again."
      );
      router.refresh();
    } finally {
      inFlightRef.current = false;
      setBusy(false);
    }
  }

  async function handleConfirmDeactivate() {
    if (inFlightRef.current || busy) return;
    inFlightRef.current = true;
    setBusy(true);
    setDeactivateError(null);

    try {
      const res = await deactivateSellerBankAccountAction();
      if (res.ok) {
        setDeactivateOpen(false);
        setPageFeedback({ type: "success", text: res.message });
        router.refresh();
      } else {
        setDeactivateError(res.message);
      }
    } catch {
      setDeactivateError(
        "Could not confirm deactivation due to a network error. We are refreshing your current account status — please check before trying again."
      );
      router.refresh();
    } finally {
      inFlightRef.current = false;
      setBusy(false);
    }
  }

  return (
    <div className="space-y-4">
      {/* Page-level Action Feedback */}
      {pageFeedback ? (
        <div
          role={pageFeedback.type === "success" ? "status" : "alert"}
          className={`flex items-center justify-between gap-3 rounded-[16px] border px-4 py-3 text-[13px] font-medium ${
            pageFeedback.type === "success"
              ? "border-[#A6F4C5] bg-[#ECFDF3] text-[#027A48]"
              : "border-[#F9C6C2] bg-[#FEF2F2] text-[#B42318]"
          }`}
        >
          <span className="inline-flex items-center gap-2">
            {pageFeedback.type === "success" ? (
              <CheckCircle2 className="h-4 w-4 shrink-0" aria-hidden="true" />
            ) : (
              <AlertCircle className="h-4 w-4 shrink-0" aria-hidden="true" />
            )}
            <span>{pageFeedback.text}</span>
          </span>
          <button
            type="button"
            onClick={() => setPageFeedback(null)}
            aria-label="Dismiss message"
            className="rounded-lg p-1 opacity-70 hover:opacity-100"
          >
            <X className="h-3.5 w-3.5" aria-hidden="true" />
          </button>
        </div>
      ) : null}

      {/* Main 60/40 Two-Column Layout */}
      <div className="grid grid-cols-1 items-start gap-4 lg:grid-cols-12">
        {/* LEFT COLUMN (~60%): Registered Payout Account + Account Management */}
        <div className="space-y-4 lg:col-span-7">
          {/* Card 1: Registered Payout Account */}
          <section
            aria-labelledby="registered-payout-heading"
            className="rounded-[20px] border border-[#ECEAF2] bg-white p-5 shadow-[0_2px_8px_rgba(20,18,26,0.04)] sm:p-6"
          >
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div className="flex items-center gap-2.5">
                <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-[#EDE5F6] text-[#4E2A84]">
                  <Landmark
                    className="h-5 w-5"
                    strokeWidth={1.9}
                    aria-hidden="true"
                  />
                </div>
                <h2
                  id="registered-payout-heading"
                  className="text-[18px] font-semibold tracking-[-0.015em] text-[#14121A]"
                >
                  Registered Payout Account
                </h2>
              </div>

              {viewState === "active" ? (
                <span className="inline-flex items-center gap-1.5 rounded-full border border-[#A6F4C5] bg-[#ECFDF3] px-3 py-1 text-[12px] font-semibold text-[#027A48]">
                  <CheckCircle2 className="h-3.5 w-3.5" aria-hidden="true" />
                  <span>Account Details Validated</span>
                </span>
              ) : viewState === "deactivated" ? (
                <span className="inline-flex items-center rounded-full border border-[#E2E0EB] bg-[#F0EEF3] px-3 py-1 text-[12px] font-semibold text-[#4A4656]">
                  Deactivated
                </span>
              ) : viewState === "re_registration_required" ? (
                <span className="inline-flex items-center gap-1.5 rounded-full border border-[#FCD9BD] bg-[#FEF3E6] px-3 py-1 text-[12px] font-semibold text-[#B54708]">
                  <AlertTriangle className="h-3.5 w-3.5" aria-hidden="true" />
                  <span>Re-registration Required</span>
                </span>
              ) : viewState === "unavailable" ? (
                <span className="inline-flex items-center gap-1.5 rounded-full border border-[#F9C6C2] bg-[#FEF2F2] px-3 py-1 text-[12px] font-semibold text-[#B42318]">
                  <AlertCircle className="h-3.5 w-3.5" aria-hidden="true" />
                  <span>Unavailable</span>
                </span>
              ) : null}
            </div>

            {/* STATE 1: Unavailable */}
            {viewState === "unavailable" ? (
              <div
                role="alert"
                className="mt-5 rounded-2xl border border-[#F9C6C2] bg-[#FEF2F2] p-5"
              >
                <p className="text-[14px] font-semibold text-[#B42318]">
                  Bank account information is temporarily unavailable
                </p>
                <p className="mt-1 text-[13px] leading-relaxed text-[#7A271A]">
                  We could not retrieve your payout account details right now.
                  Account actions are disabled until your current status loads.
                </p>
                <button
                  type="button"
                  onClick={() => router.refresh()}
                  className="bu-press mt-4 inline-flex h-9 cursor-pointer items-center gap-1.5 rounded-xl border border-[#F9C6C2] bg-white px-4 text-[13px] font-semibold text-[#B42318] hover:bg-[#FFF5F5]"
                >
                  <RefreshCw className="h-3.5 w-3.5" aria-hidden="true" />
                  <span>Retry</span>
                </button>
              </div>
            ) : viewState === "active" && account ? (
              /* STATE 2: Active & Validated */
              <div className="mt-5 space-y-5">
                <dl className="divide-y divide-[#E6E3EE] rounded-2xl border border-[#ECEAF2] bg-[#FAF9FC] px-4 py-1 text-[13.5px]">
                  <div className="flex items-center justify-between gap-4 py-3">
                    <dt className="text-[#5B5668]">Bank</dt>
                    <dd className="text-right font-semibold text-[#14121A]">
                      {account.bankName}
                    </dd>
                  </div>
                  <div className="flex items-center justify-between gap-4 py-3">
                    <dt className="text-[#5B5668]">Account Holder</dt>
                    <dd className="text-right font-semibold text-[#14121A]">
                      {account.accountHolderName}
                    </dd>
                  </div>
                  <div className="flex items-center justify-between gap-4 py-3">
                    <dt className="text-[#5B5668]">Account Number</dt>
                    <dd className="tabular-price text-right font-mono font-bold text-[#14121A]">
                      {account.accountNumberMasked}
                    </dd>
                  </div>
                  <div className="flex items-center justify-between gap-4 py-3">
                    <dt className="text-[#5B5668]">Account Status</dt>
                    <dd>
                      <span className="inline-flex items-center rounded-full bg-[#ECFDF3] px-2.5 py-0.5 text-[12px] font-semibold text-[#027A48]">
                        Active
                      </span>
                    </dd>
                  </div>
                  <div className="flex items-center justify-between gap-4 py-3">
                    <dt className="text-[#5B5668]">Last Updated</dt>
                    <dd className="tabular-price text-right text-[#4A4656]">
                      {formatMytDateTime(account.updatedAt)}
                    </dd>
                  </div>
                </dl>

                <button
                  type="button"
                  disabled={busy}
                  onClick={(e) => openFormDialog(e.currentTarget)}
                  className="bu-press inline-flex h-11 w-full cursor-pointer items-center justify-center gap-2 rounded-xl bg-[#4E2A84] px-5 text-[14px] font-semibold text-white shadow-[0_4px_14px_rgba(78,42,132,0.22)] transition-colors hover:bg-[#381C63] disabled:cursor-not-allowed disabled:opacity-50"
                >
                  <Pencil className="h-4 w-4" aria-hidden="true" />
                  <span>Replace Account</span>
                </button>
              </div>
            ) : viewState === "deactivated" && account ? (
              /* STATE 3: Deactivated */
              <div className="mt-5 space-y-4">
                <div className="rounded-2xl border border-[#E2E0EB] bg-[#FAF9FC] p-4">
                  <p className="text-[14px] font-semibold text-[#14121A]">
                    Your payout account is currently deactivated
                  </p>
                  <p className="mt-1 text-[13px] leading-relaxed text-[#5B5668]">
                    Withdrawals are disabled until you register an active payout
                    account. Your existing earnings and withdrawal history are
                    retained.
                  </p>
                  <dl className="mt-3 space-y-1.5 border-t border-[#ECEAF2] pt-3 text-[12.5px]">
                    <div className="flex justify-between gap-3">
                      <dt className="text-[#6B6779]">Previous Bank</dt>
                      <dd className="font-medium text-[#14121A]">
                        {account.bankName} ({account.accountNumberMasked})
                      </dd>
                    </div>
                    <div className="flex justify-between gap-3">
                      <dt className="text-[#6B6779]">Last Updated</dt>
                      <dd className="tabular-price text-[#4A4656]">
                        {formatMytDateTime(
                          account.deactivatedAt || account.updatedAt
                        )}
                      </dd>
                    </div>
                  </dl>
                </div>

                <button
                  type="button"
                  disabled={busy}
                  onClick={(e) => openFormDialog(e.currentTarget)}
                  className="bu-press inline-flex h-11 w-full cursor-pointer items-center justify-center gap-2 rounded-xl bg-[#4E2A84] px-5 text-[14px] font-semibold text-white shadow-[0_4px_14px_rgba(78,42,132,0.22)] transition-colors hover:bg-[#381C63] disabled:cursor-not-allowed disabled:opacity-50"
                >
                  <Plus className="h-4 w-4" aria-hidden="true" />
                  <span>Register Bank Account</span>
                </button>
              </div>
            ) : viewState === "re_registration_required" && account ? (
              /* STATE 4: Re-registration Required */
              <div className="mt-5 space-y-4">
                <div className="rounded-2xl border border-[#FCD9BD] bg-[#FEF3E6] p-4">
                  <p className="text-[14px] font-semibold text-[#B54708]">
                    Re-registration required before withdrawing
                  </p>
                  <p className="mt-1 text-[13px] leading-relaxed text-[#7A3508]">
                    Your previous payout account details must be entered again
                    so they can be securely encrypted. Withdrawals remain
                    unavailable until you complete registration.
                  </p>
                  <p className="mt-2 text-[12px] text-[#7A3508]">
                    Previous record: <strong>{account.bankName}</strong> (
                    {account.accountNumberMasked})
                  </p>
                </div>

                <button
                  type="button"
                  disabled={busy}
                  onClick={(e) => openFormDialog(e.currentTarget)}
                  className="bu-press inline-flex h-11 w-full cursor-pointer items-center justify-center gap-2 rounded-xl bg-[#4E2A84] px-5 text-[14px] font-semibold text-white shadow-[0_4px_14px_rgba(78,42,132,0.22)] transition-colors hover:bg-[#381C63] disabled:cursor-not-allowed disabled:opacity-50"
                >
                  <Plus className="h-4 w-4" aria-hidden="true" />
                  <span>Register Bank Account</span>
                </button>
              </div>
            ) : (
              /* STATE 5: No Registered Account */
              <div className="mt-5 space-y-4">
                <div className="rounded-2xl border border-dashed border-[#D5D1E3] bg-[#FAF9FC] p-5 text-center">
                  <p className="text-[14.5px] font-semibold text-[#14121A]">
                    No payout account registered yet
                  </p>
                  <p className="mx-auto mt-1 max-w-md text-[13px] leading-relaxed text-[#5B5668]">
                    Register an active Malaysian bank account to request
                    withdrawals of your eligible seller earnings (minimum RM
                    2.00).
                  </p>
                </div>

                <button
                  type="button"
                  disabled={busy}
                  onClick={(e) => openFormDialog(e.currentTarget)}
                  className="bu-press inline-flex h-11 w-full cursor-pointer items-center justify-center gap-2 rounded-xl bg-[#4E2A84] px-5 text-[14px] font-semibold text-white shadow-[0_4px_14px_rgba(78,42,132,0.22)] transition-colors hover:bg-[#381C63] disabled:cursor-not-allowed disabled:opacity-50"
                >
                  <Plus className="h-4 w-4" aria-hidden="true" />
                  <span>Register Bank Account</span>
                </button>
              </div>
            )}
          </section>

          {/* Card 2: Account Management (Only when active account is eligible for deactivation) */}
          {viewState === "active" ? (
            <section
              aria-labelledby="account-management-heading"
              className="rounded-[20px] border border-[#ECEAF2] bg-white p-5 shadow-[0_2px_8px_rgba(20,18,26,0.04)]"
            >
              <div className="flex items-start gap-3.5">
                <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-[#FEF2F2] text-[#B42318]">
                  <Trash2
                    className="h-4 w-4"
                    strokeWidth={1.9}
                    aria-hidden="true"
                  />
                </div>
                <div className="min-w-0 flex-1">
                  <h2
                    id="account-management-heading"
                    className="text-[16px] font-semibold text-[#14121A]"
                  >
                    Account Management
                  </h2>
                  <p className="mt-1 text-[13px] leading-relaxed text-[#5B5668]">
                    Deactivate this account to disable future withdrawal
                    requests. Your earnings and withdrawal history will be
                    retained.
                  </p>

                  <button
                    type="button"
                    disabled={busy}
                    onClick={(e) => openDeactivateDialog(e.currentTarget)}
                    className="bu-press mt-4 inline-flex h-9 cursor-pointer items-center gap-1.5 rounded-xl border border-[#F9C6C2] bg-white px-4 text-[13px] font-semibold text-[#B42318] transition-colors hover:bg-[#FEF2F2] disabled:cursor-not-allowed disabled:opacity-50"
                  >
                    <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
                    <span>Deactivate Account</span>
                  </button>
                </div>
              </div>
            </section>
          ) : null}
        </div>

        {/* RIGHT COLUMN (~40%): Security & Privacy + Seller Withdrawals Shortcut */}
        <div className="space-y-4 lg:col-span-5">
          {/* Card 3: Security & Privacy */}
          <section
            aria-labelledby="security-privacy-heading"
            className="rounded-[20px] border border-[#ECEAF2] bg-white p-5 shadow-[0_2px_8px_rgba(20,18,26,0.04)]"
          >
            <div className="flex items-center gap-2.5">
              <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-[#EDE5F6] text-[#4E2A84]">
                <Shield
                  className="h-4 w-4"
                  strokeWidth={1.9}
                  aria-hidden="true"
                />
              </div>
              <h2
                id="security-privacy-heading"
                className="text-[16px] font-semibold text-[#14121A]"
              >
                Security &amp; Privacy
              </h2>
            </div>

            <ul className="mt-4 divide-y divide-[#F0EEF3] text-[13px]">
              <li className="flex items-start gap-3 py-3 first:pt-0">
                <Lock
                  className="mt-0.5 h-4 w-4 shrink-0 text-[#4E2A84]"
                  aria-hidden="true"
                />
                <div>
                  <p className="font-semibold text-[#14121A]">
                    Encrypted account details
                  </p>
                  <p className="mt-0.5 text-[12.5px] text-[#5B5668]">
                    Full account numbers are encrypted on the server.
                  </p>
                </div>
              </li>
              <li className="flex items-start gap-3 py-3">
                <EyeOff
                  className="mt-0.5 h-4 w-4 shrink-0 text-[#4E2A84]"
                  aria-hidden="true"
                />
                <div>
                  <p className="font-semibold text-[#14121A]">
                    Masked information
                  </p>
                  <p className="mt-0.5 text-[12.5px] text-[#5B5668]">
                    Registered account numbers are displayed in masked format.
                  </p>
                </div>
              </li>
              <li className="flex items-start gap-3 py-3 last:pb-0">
                <ShieldCheck
                  className="mt-0.5 h-4 w-4 shrink-0 text-[#4E2A84]"
                  aria-hidden="true"
                />
                <div>
                  <p className="font-semibold text-[#14121A]">
                    Safe account management
                  </p>
                  <p className="mt-0.5 text-[12.5px] text-[#5B5668]">
                    Buy-U never requests your banking password, ATM PIN, TAC or
                    OTP.
                  </p>
                </div>
              </li>
            </ul>

            <p className="mt-4 rounded-xl bg-[#FAF9FC] p-3 text-[12px] leading-relaxed text-[#5B5668]">
              <strong className="font-semibold text-[#14121A]">
                Account Details Validated
              </strong>{" "}
              indicates internal format validation only — not live bank
              ownership verification or bank integration.
            </p>
          </section>

          {/* Card 4: Seller Withdrawals Shortcut */}
          <section
            aria-labelledby="seller-withdrawals-shortcut-heading"
            className="rounded-[20px] border border-[#ECEAF2] bg-white p-5 shadow-[0_2px_8px_rgba(20,18,26,0.04)]"
          >
            <div className="flex items-start gap-3">
              <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-[#EDE5F6] text-[#4E2A84]">
                <Wallet
                  className="h-5 w-5"
                  strokeWidth={1.9}
                  aria-hidden="true"
                />
              </div>
              <div>
                <h2
                  id="seller-withdrawals-shortcut-heading"
                  className="text-[16px] font-semibold text-[#14121A]"
                >
                  Seller Withdrawals
                </h2>
                <p className="mt-0.5 text-[13px] text-[#5B5668]">
                  Manage eligible earnings and track withdrawal requests.
                </p>
              </div>
            </div>

            <div className="mt-4 border-t border-[#F0EEF3] pt-3">
              <Link
                href="/seller/withdrawals"
                className="inline-flex w-full items-center justify-between rounded-xl px-1 py-1 text-[13.5px] font-semibold text-[#4E2A84] transition-colors hover:text-[#381C63]"
              >
                <span>View Withdrawals</span>
                <ChevronRight className="h-4 w-4" aria-hidden="true" />
              </Link>
            </div>
          </section>
        </div>
      </div>

      {/* DIALOG 1: Register / Replace Payout Account */}
      {formOpen ? (
        <div
          role="dialog"
          aria-modal="true"
          aria-labelledby="bank-form-dialog-title"
          className="fixed inset-0 z-50 flex items-center justify-center bg-[#14121A]/50 p-4 backdrop-blur-[2px]"
          onClick={closeFormDialog}
        >
          <div
            className="anim-popover-in max-h-[90vh] w-full max-w-lg overflow-y-auto rounded-[20px] border border-[#E2E0EB] bg-white p-6 shadow-[0_16px_48px_rgba(20,18,26,0.22)]"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-start justify-between gap-3">
              <div>
                <h2
                  id="bank-form-dialog-title"
                  className="text-[18px] font-semibold text-[#14121A]"
                >
                  {isReplaceMode
                    ? "Replace Payout Account"
                    : "Register Payout Account"}
                </h2>
                <p className="mt-1 text-[12.5px] leading-relaxed text-[#5B5668]">
                  {isReplaceMode
                    ? "Replacing your account updates the destination for future withdrawals. Previously recorded withdrawals retain their original destination snapshots."
                    : "Enter a Malaysian bank account for your seller withdrawals. Previously recorded withdrawals always retain their original destination snapshots."}
                </p>
              </div>
              <button
                type="button"
                aria-label="Close dialog"
                disabled={busy}
                onClick={closeFormDialog}
                className="rounded-lg p-1 text-[#6B6779] hover:bg-[#F0EEF3] hover:text-[#14121A] disabled:opacity-40"
              >
                <X className="h-4 w-4" aria-hidden="true" />
              </button>
            </div>

            <form onSubmit={handleSave} className="mt-4 space-y-3.5 text-[13px]">
              <div>
                <label
                  htmlFor="bank-name"
                  className="block font-semibold text-[#14121A]"
                >
                  Malaysian Bank
                </label>
                <select
                  ref={bankSelectRef}
                  id="bank-name"
                  disabled={busy}
                  value={bankName}
                  onChange={(e) => setBankName(e.target.value)}
                  className="mt-1 h-10 w-full rounded-xl border border-[#E2E0EB] bg-white px-3 text-[13px] font-medium text-[#14121A] focus:border-[#4E2A84] focus:outline-none disabled:bg-[#F7F7F9]"
                >
                  {MALAYSIAN_BANKS.map((b) => (
                    <option key={b} value={b}>
                      {b}
                    </option>
                  ))}
                </select>
              </div>

              <div>
                <label
                  htmlFor="holder-name"
                  className="block font-semibold text-[#14121A]"
                >
                  Account Holder Name
                </label>
                <input
                  id="holder-name"
                  type="text"
                  required
                  minLength={3}
                  maxLength={100}
                  disabled={busy}
                  value={holderName}
                  onChange={(e) => setHolderName(e.target.value)}
                  placeholder="Full name as registered with bank"
                  className="mt-1 h-10 w-full rounded-xl border border-[#E2E0EB] bg-white px-3.5 text-[13px] text-[#14121A] focus:border-[#4E2A84] focus:outline-none disabled:bg-[#F7F7F9]"
                />
              </div>

              <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                <div>
                  <label
                    htmlFor="acct-num"
                    className="block font-semibold text-[#14121A]"
                  >
                    Bank Account Number
                  </label>
                  <input
                    id="acct-num"
                    type="text"
                    inputMode="numeric"
                    autoComplete="off"
                    required
                    disabled={busy}
                    value={accountNumber}
                    onChange={(e) =>
                      setAccountNumber(
                        e.target.value.replace(/\D/g, "").slice(0, 18)
                      )
                    }
                    placeholder="8–18 digits"
                    className="tabular-price mt-1 h-10 w-full rounded-xl border border-[#E2E0EB] bg-white px-3.5 font-mono text-[13px] text-[#14121A] focus:border-[#4E2A84] focus:outline-none disabled:bg-[#F7F7F9]"
                  />
                </div>

                <div>
                  <label
                    htmlFor="acct-confirm"
                    className="block font-semibold text-[#14121A]"
                  >
                    Confirm Account Number
                  </label>
                  <input
                    id="acct-confirm"
                    type="text"
                    inputMode="numeric"
                    autoComplete="off"
                    required
                    disabled={busy}
                    value={confirmNumber}
                    onChange={(e) =>
                      setConfirmNumber(
                        e.target.value.replace(/\D/g, "").slice(0, 18)
                      )
                    }
                    placeholder="Re-enter digits"
                    className="tabular-price mt-1 h-10 w-full rounded-xl border border-[#E2E0EB] bg-white px-3.5 font-mono text-[13px] text-[#14121A] focus:border-[#4E2A84] focus:outline-none disabled:bg-[#F7F7F9]"
                  />
                </div>
              </div>

              <label className="flex items-start gap-2.5 rounded-xl border border-[#ECEAF2] bg-[#FAF9FC] p-3 text-[12.5px] leading-relaxed text-[#4A4656]">
                <input
                  type="checkbox"
                  disabled={busy}
                  checked={confirmed}
                  onChange={(e) => setConfirmed(e.target.checked)}
                  className="mt-0.5 h-4 w-4 shrink-0 accent-[#4E2A84]"
                />
                <span>
                  I confirm these payout account details are accurate. I
                  understand disbursement is simulated for FYP testing and no
                  real bank transfers occur.
                </span>
              </label>

              {dialogError ? (
                <p
                  role="alert"
                  className="flex items-start gap-2 rounded-xl bg-[#FEF2F2] px-3 py-2.5 text-[12.5px] font-medium text-[#B42318]"
                >
                  <AlertCircle
                    className="mt-0.5 h-4 w-4 shrink-0"
                    aria-hidden="true"
                  />
                  <span>{dialogError}</span>
                </p>
              ) : null}

              <div className="flex flex-wrap items-center justify-end gap-2 pt-2">
                <button
                  type="button"
                  disabled={busy}
                  onClick={closeFormDialog}
                  className="bu-press h-10 cursor-pointer rounded-xl border border-[#E2E0EB] bg-white px-4 text-[13px] font-semibold text-[#4A4656] hover:bg-[#F7F7F9] disabled:opacity-50"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={busy}
                  className="bu-press inline-flex h-10 cursor-pointer items-center gap-1.5 rounded-xl bg-[#4E2A84] px-5 text-[13px] font-semibold text-white hover:bg-[#381C63] disabled:opacity-50"
                >
                  {busy ? (
                    <Loader2
                      className="h-4 w-4 animate-spin"
                      aria-hidden="true"
                    />
                  ) : (
                    <ShieldCheck className="h-4 w-4" aria-hidden="true" />
                  )}
                  <span>
                    {isReplaceMode
                      ? "Save & Replace Account"
                      : "Save Bank Account"}
                  </span>
                </button>
              </div>
            </form>
          </div>
        </div>
      ) : null}

      {/* DIALOG 2: Deactivate Payout Account Confirmation */}
      {deactivateOpen ? (
        <div
          role="dialog"
          aria-modal="true"
          aria-labelledby="deactivate-bank-dialog-title"
          className="fixed inset-0 z-50 flex items-center justify-center bg-[#14121A]/50 p-4 backdrop-blur-[2px]"
          onClick={closeDeactivateDialog}
        >
          <div
            className="anim-popover-in w-full max-w-md rounded-[20px] border border-[#E2E0EB] bg-white p-6 shadow-[0_16px_48px_rgba(20,18,26,0.22)]"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-start justify-between gap-3">
              <div className="flex items-center gap-2.5">
                <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-[#FEF2F2] text-[#B42318]">
                  <AlertTriangle className="h-5 w-5" aria-hidden="true" />
                </div>
                <h2
                  id="deactivate-bank-dialog-title"
                  className="text-[17px] font-semibold text-[#14121A]"
                >
                  Deactivate Payout Account?
                </h2>
              </div>
              <button
                type="button"
                aria-label="Close dialog"
                disabled={busy}
                onClick={closeDeactivateDialog}
                className="rounded-lg p-1 text-[#6B6779] hover:bg-[#F0EEF3] hover:text-[#14121A] disabled:opacity-40"
              >
                <X className="h-4 w-4" aria-hidden="true" />
              </button>
            </div>

            <p className="mt-3 text-[13.5px] leading-relaxed text-[#4A4656]">
              You will not be able to request new withdrawals until you register
              an active payout account. Your existing earnings and withdrawal
              history will be retained.
            </p>

            {deactivateError ? (
              <p
                role="alert"
                className="mt-3 flex items-start gap-2 rounded-xl bg-[#FEF2F2] px-3 py-2.5 text-[12.5px] font-medium text-[#B42318]"
              >
                <AlertCircle
                  className="mt-0.5 h-4 w-4 shrink-0"
                  aria-hidden="true"
                />
                <span>{deactivateError}</span>
              </p>
            ) : null}

            <div className="mt-5 flex items-center justify-end gap-2">
              <button
                ref={cancelDeactivateRef}
                type="button"
                disabled={busy}
                onClick={closeDeactivateDialog}
                className="bu-press h-10 cursor-pointer rounded-xl border border-[#E2E0EB] bg-white px-4 text-[13px] font-semibold text-[#4A4656] hover:bg-[#F7F7F9] disabled:opacity-50"
              >
                Cancel
              </button>
              <button
                type="button"
                disabled={busy}
                onClick={handleConfirmDeactivate}
                className="bu-press inline-flex h-10 cursor-pointer items-center gap-1.5 rounded-xl bg-[#B42318] px-4 text-[13px] font-semibold text-white hover:bg-[#912018] disabled:opacity-50"
              >
                {busy ? (
                  <Loader2
                    className="h-4 w-4 animate-spin"
                    aria-hidden="true"
                  />
                ) : (
                  <Trash2 className="h-4 w-4" aria-hidden="true" />
                )}
                <span>Deactivate Account</span>
              </button>
            </div>
          </div>
        </div>
      ) : null}
    </div>
  );
}
