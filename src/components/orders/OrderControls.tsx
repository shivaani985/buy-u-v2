"use client";

import { useRouter } from "next/navigation";
import { useState } from "react";
import { Loader2, MessageCircle } from "lucide-react";
import { retryCheckoutSandboxBillAction, retryOrderSandboxBillAction } from "@/app/checkout/actions";
import { startConversationAction } from "@/app/messages/actions";
import { cancelUnpaidOrderAction } from "@/app/orders/actions";
import { LATE_PAYMENT_GUIDANCE } from "@/lib/orders/lifecycle";
import { orderButton, orderPrimary } from "@/components/orders/OrderDisplay";

export function PaymentControls({
  checkoutId,
  orderId,
  orderCode,
  deadline,
  now,
  underReview,
  canPay,
  canCancel = false,
  isSharedCheckout = false,
  showStatus = false,
  onCancelled,
}: {
  checkoutId?: string;
  orderId?: string;
  orderCode?: string;
  deadline: string | null;
  now: number;
  underReview: boolean;
  canPay: boolean;
  canCancel?: boolean;
  isSharedCheckout?: boolean;
  showStatus?: boolean;
  onCancelled?: (message: string) => void;
}) {
  const router = useRouter();
  const [busy, setBusy] = useState<"pay" | "verify" | "cancel" | null>(null);
  const [confirmCancel, setConfirmCancel] = useState(false);
  const [message, setMessage] = useState("");
  const remaining = deadline ? Math.max(0, Math.ceil((Date.parse(deadline) - now) / 1000)) : null;
  const expired = remaining === 0;
  async function run(mode: "pay" | "verify") {
    setMessage("");
    setBusy(mode);
    try {
      if (mode === "verify") {
        const response = await fetch("/api/payments/toyyibpay/verify", {
          method: "POST", headers: { "Content-Type": "application/json" },
          body: JSON.stringify(checkoutId ? { checkoutSessionId: checkoutId } : { orderId }),
        });
        const result = await response.json();
        setMessage(result.message ?? result.error ?? "Payment status checked.");
      } else {
        const result = checkoutId ? await retryCheckoutSandboxBillAction(checkoutId) : await retryOrderSandboxBillAction(orderId ?? "");
        if (result.ok && result.billUrl) {
          window.location.assign(result.billUrl);
          return;
        }
        setMessage(result.error ?? "Unable to open ToyyibPay. Try checking your payment status.");
      }
      router.refresh();
    } catch {
      setMessage("Could not reach the payment service. Please try again.");
    } finally {
      setBusy(null);
    }
  }

  async function runCancel() {
    setMessage("");
    setBusy("cancel");
    try {
      const result = await cancelUnpaidOrderAction({
        checkoutSessionId: checkoutId,
        orderId: checkoutId ? undefined : orderId,
      });
      setConfirmCancel(false);
      if (result.ok) {
        onCancelled?.(result.message);
        router.refresh();
        return;
      }
      setMessage(result.message);
      if (result.outcome !== "error") {
        router.refresh();
      }
    } catch {
      setConfirmCancel(false);
      setMessage("Could not cancel this order right now. Please try again.");
    } finally {
      setBusy(null);
    }
  }

  if (underReview) return <p className="max-w-prose text-sm text-amber-900">{LATE_PAYMENT_GUIDANCE}</p>;
  if (!canPay && !canCancel && !showStatus) return null;
  return (
    <div className="space-y-2">
      {canPay && remaining !== null && (
        <p role={remaining === 300 || expired ? "status" : undefined} className={`tabular-nums text-xs font-semibold ${remaining <= 300 ? "text-red-800" : "text-ink-secondary"}`}>
          {expired ? "Payment Expired" : `${Math.floor(remaining / 60)}:${String(remaining % 60).padStart(2, "0")} remaining${remaining <= 300 ? " · Payment due soon" : ""}`}
        </p>
      )}
      <div className="flex flex-wrap gap-2">
        {canPay && !expired && (
          <button type="button" className={orderPrimary} disabled={Boolean(busy)} onClick={() => run("pay")}>
            {busy === "pay" ? "Opening ToyyibPay…" : "Pay Now"}
          </button>
        )}
        {showStatus && (
          <button type="button" className={orderButton} disabled={Boolean(busy)} onClick={() => run("verify")}>
            {busy === "verify" ? "Checking…" : "Check Payment Status"}
          </button>
        )}
        {canCancel && !expired && (
          <button
            type="button"
            disabled={Boolean(busy)}
            onClick={() => {
              setMessage("");
              setConfirmCancel(true);
            }}
            className="inline-flex min-h-10 cursor-pointer items-center justify-center gap-1.5 rounded-xl border border-[#F0C2C0] bg-white px-3.5 py-2 text-xs font-bold text-[#B42318] transition-colors hover:border-[#B42318] hover:bg-[#FEF2F2] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#B42318] disabled:cursor-not-allowed disabled:opacity-50 sm:text-sm press-feedback"
          >
            Cancel Order
          </button>
        )}
      </div>
      {message && <p role="status" className="max-w-prose text-sm text-ink-secondary">{message}</p>}

      {confirmCancel ? (
        <div
          role="dialog"
          aria-modal="true"
          aria-labelledby="cancel-order-dialog-title"
          className="fixed inset-0 z-50 flex items-center justify-center bg-[#14121A]/50 p-4 backdrop-blur-[1px]"
        >
          <div className="w-full max-w-md rounded-2xl border border-[#E6E3EE] bg-white p-5 shadow-xl">
            <h3
              id="cancel-order-dialog-title"
              className="text-base font-extrabold text-[#14121A]"
            >
              {isSharedCheckout ? "Cancel shared checkout?" : "Cancel unpaid order?"}
            </h3>
            <p className="mt-2 text-sm text-[#4A4656]">
              {orderCode ? (
                <>
                  Cancel{" "}
                  <strong className="font-mono text-[#14121A]">#{orderCode}</strong>
                  ?{" "}
                </>
              ) : null}
              {isSharedCheckout
                ? "This cancels all unpaid orders in this shared checkout together and removes payment links."
                : "This cancels your unpaid order and removes payment access."}
            </p>
            <p className="mt-2 rounded-xl bg-[#FAF9FC] p-3 text-xs text-[#6B6779]">
              Reserved inventory will be released back to the marketplace. Before cancelling, we verify that no FPX payment has cleared.
            </p>
            <div className="mt-5 flex justify-end gap-2">
              <button
                type="button"
                disabled={busy === "cancel"}
                onClick={() => setConfirmCancel(false)}
                className="rounded-xl border border-[#CFCBD9] bg-white px-4 py-2 text-xs font-bold text-[#14121A] hover:bg-[#FAF9FC] disabled:opacity-50"
              >
                Keep Order
              </button>
              <button
                type="button"
                disabled={busy === "cancel"}
                onClick={runCancel}
                className="inline-flex items-center gap-1.5 rounded-xl bg-[#B42318] px-4 py-2 text-xs font-bold text-white hover:bg-[#911C13] disabled:opacity-50"
              >
                {busy === "cancel" ? (
                  <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden="true" />
                ) : null}
                <span>{busy === "cancel" ? "Cancelling…" : "Yes, Cancel Order"}</span>
              </button>
            </div>
          </div>
        </div>
      ) : null}
    </div>
  );
}

export function OrderContact({ orderId, orderItemId, recipientId, seller }: {
  orderId: string; orderItemId?: string; recipientId: string; seller?: boolean;
}) {
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  async function contact() {
    setBusy(true);
    setError("");
    try {
      const result = await startConversationAction({
        sellerId: recipientId, orderId, orderItemId,
      });
      if (result.ok && result.href) router.push(result.href);
      else setError(result.error ?? "Could not open this conversation.");
    } catch {
      setError("Could not open this conversation.");
    } finally {
      setBusy(false);
    }
  }
  return <div>
    <button type="button" className={orderItemId
      ? "inline-flex min-h-9 items-center gap-1.5 rounded-lg px-2 py-1 text-xs font-bold text-brand-purple hover:bg-[#F4F1FA] disabled:opacity-50"
      : orderButton} onClick={contact} disabled={busy}>
      <MessageCircle className="size-4" aria-hidden="true" />{busy ? "Opening chat…" : orderItemId ? "Chat about item" : seller ? "Contact Buyer" : "Contact Seller"}
    </button>
    {error && <p role="alert" className="mt-1 max-w-60 text-xs text-red-800">{error}</p>}
  </div>;
}
