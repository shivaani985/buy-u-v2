"use client";

import { useEffect, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { KeyRound } from "lucide-react";
import { revealOrderCompletionPinAction } from "@/app/orders/actions";
import { orderButton, orderPrimary } from "@/components/orders/OrderDisplay";
import {
  formatCollectionNotStartedMessage,
  isBeforePreorderCollectionStart,
} from "@/lib/orders/lifecycle";

export function CompletionPin({
  orderId,
  mode,
  collectionStart,
  now,
}: {
  orderId: string;
  mode: "unified" | "legacy";
  collectionStart?: string | null;
  now?: number;
}) {
  const router = useRouter();
  const [acknowledged, setAcknowledged] = useState(false);
  const [pin, setPin] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [feedback, setFeedback] = useState("");
  const request = useRef(0);
  const beforeCollection = isBeforePreorderCollectionStart(collectionStart, now);
  useEffect(() => {
    const clearWhenHidden = () => {
      if (document.visibilityState === "hidden") {
        request.current += 1;
        setPin(null);
        setBusy(false);
        setFeedback("");
        setAcknowledged(false);
      }
    };
    document.addEventListener("visibilitychange", clearWhenHidden);
    return () => document.removeEventListener("visibilitychange", clearWhenHidden);
  }, []);

  function clear() {
    request.current += 1;
    setPin(null);
    setBusy(false);
    setFeedback("");
  }

  async function reveal() {
    if (beforeCollection || !acknowledged || busy) return;
    const current = ++request.current;
    setBusy(true);
    setFeedback("");
    try {
      const result = await revealOrderCompletionPinAction(orderId, acknowledged);
      if (request.current !== current) return;
      if (result.pin !== null) setPin(result.pin);
      else {
        setFeedback(result.error ?? "The PIN is no longer available.");
        router.refresh();
      }
    } catch {
      if (request.current === current) setFeedback("Could not retrieve the PIN. Try again.");
    } finally {
      if (request.current === current) setBusy(false);
    }
  }

  async function copy() {
    if (!pin) return;
    const current = request.current;
    try {
      await navigator.clipboard.writeText(pin);
      if (request.current === current) setFeedback("PIN copied.");
    } catch {
      if (request.current === current) setFeedback("Could not copy the PIN.");
    }
  }

  return (
    <section className="min-w-0 overflow-hidden rounded-2xl border border-[#4E2A84]/25 bg-white p-5 ring-1 ring-[#4E2A84]/10">
      <div className="mb-2.5 flex items-center gap-2">
        <span className="flex h-7 w-7 items-center justify-center rounded-lg bg-[#F4F0FA] text-[#4E2A84]">
          <KeyRound className="h-4 w-4" aria-hidden="true" />
        </span>
        <h2 className="text-base font-bold text-[#14121A]">
          Order Completion PIN
        </h2>
      </div>
      <p className="text-xs leading-relaxed text-[#4A4656] sm:text-sm">
        {mode === "unified"
          ? "Only share this PIN after you have received your product or service and are satisfied with it. Once the seller verifies the PIN, your order will be marked as completed."
          : "Only share this PIN after you have received and checked your product or service. After the seller verifies it, return here to confirm receipt and complete the order."}
      </p>
      {beforeCollection && (
        <p role="status" className="my-3 rounded-xl border border-amber-200 bg-amber-50 px-3.5 py-2.5 text-xs font-semibold text-amber-900 sm:text-sm">
          {formatCollectionNotStartedMessage(collectionStart)}
        </p>
      )}
      <label className={`my-3 flex min-h-11 items-start gap-2.5 text-xs font-semibold text-[#14121A] sm:text-sm ${beforeCollection ? "cursor-not-allowed opacity-60" : "cursor-pointer"}`}>
        <input type="checkbox" checked={acknowledged} disabled={beforeCollection} className="mt-0.5 size-4 shrink-0 accent-[#4E2A84] disabled:cursor-not-allowed"
          onChange={(event) => { setAcknowledged(event.target.checked); if (!event.target.checked) clear(); }} />
        <span>I have received and checked my product or service, and I am ready to complete this order.</span>
      </label>
      <p aria-label={pin ? `Completion PIN ${pin.split("").join(" ")}` : "Completion PIN hidden"}
        className="mb-3 rounded-xl border border-[#E5DFF2] bg-[#F4F0FA] px-4 py-3 text-center font-mono text-xl font-extrabold tracking-[0.35em] tabular-nums text-[#4E2A84]">
        {pin ?? "••••••"}
      </p>
      <div className="flex flex-wrap gap-2">
        {pin ? <>
          <button type="button" className={orderButton} onClick={clear}>Hide PIN</button>
          <button type="button" className={orderPrimary} onClick={copy}>Copy PIN</button>
        </> : <button type="button" className={`${orderPrimary} w-full`} disabled={beforeCollection || !acknowledged || busy} onClick={reveal}>
          {busy ? "Revealing…" : "Reveal PIN"}
        </button>}
      </div>
      {feedback && <p role="status" className="mt-2.5 text-xs font-semibold text-[#008285]">{feedback}</p>}
    </section>
  );
}
