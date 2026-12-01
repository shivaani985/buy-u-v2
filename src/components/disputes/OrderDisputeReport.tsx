"use client";

import { useRef, useState, type FormEvent } from "react";
import { useRouter } from "next/navigation";
import { Flag } from "lucide-react";
import { openOrderDisputeAction } from "@/app/disputes/actions";
import { DisputeEvidenceUploader, useEvidenceSubmission, type UploadedEvidenceItem } from "./DisputeEvidenceUploader";
import { orderButton } from "@/components/orders/OrderDisplay";
import { getReportReasons, type DisputeRole } from "@/lib/disputes/validation";
import { formatSenToRm } from "@/lib/format";
import type { BuyerOrderView } from "@/lib/orders/data";
import type { SellerOrderView } from "@/lib/orders/seller-data";

const inputClass = "mt-1 w-full rounded-xl border border-border-crisp bg-white px-3 py-2 text-sm";

export function OrderDisputeReport({ order, role, now, eligible }: {
  order: BuyerOrderView | SellerOrderView; role: DisputeRole; now: number; eligible: boolean;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  const router = useRouter();
  const [reason, setReason] = useState("");
  const [evidence, setEvidence] = useState<UploadedEvidenceItem[]>([]);
  const { busy, blocked, start, finish, onBlockedChange } = useEvidenceSubmission();
  const [error, setError] = useState("");
  const [confirmation, setConfirmation] = useState("");
  const reasons = getReportReasons(role, order, now);

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (confirmation || !start()) return;
    const form = event.currentTarget;
    const values = new FormData(form);
    setError("");
    try {
      const result = await openOrderDisputeAction({
        orderId: order.id,
        reasonCode: reason,
        description: String(values.get("description") ?? ""),
        customReason: String(values.get("customReason") ?? ""),
        evidencePaths: evidence.map((item) => item.path),
      });
      if (!result.ok) {
        setError(result.message);
        return;
      }
      form.reset();
      setReason("");
      setEvidence([]);
      dialog.current?.close();
      setConfirmation(result.message);
      router.refresh();
    } catch {
      setError("Could not submit the dispute. Please try again.");
    } finally {
      finish();
    }
  }

  return <>
    {eligible && !confirmation && <button type="button" className={orderButton} onClick={() => dialog.current?.showModal()}>
      <Flag className="size-4" aria-hidden="true" /> Report an Issue
    </button>}
    {confirmation && <p role="status" className="text-sm">{confirmation}</p>}
    <dialog ref={dialog} aria-labelledby="report-order-title"
      onCancel={(event) => { if (busy) event.preventDefault(); }}
      className="m-auto max-h-[90vh] w-[calc(100%-2rem)] max-w-lg overflow-y-auto rounded-2xl border border-border-crisp bg-white p-5 shadow-xl backdrop:bg-black/40">
      <form onSubmit={submit} className="space-y-3">
        <h2 id="report-order-title" className="text-base font-extrabold">Report an Issue · #{order.orderCode}</h2>
        <div className="rounded-xl border border-border-crisp bg-[#FAF9FC] p-3 text-sm">
          {order.items.map((item) => <p key={item.id}>{item.title} × {item.quantity}</p>)}
          <p className="mt-1 font-semibold">{formatSenToRm(order.subtotalSen)}</p>
        </div>
        <label className="block text-sm font-semibold">
          Reason
          <select required className={inputClass} value={reason} onChange={(event) => setReason(event.target.value)}>
            <option value="">Select a reason</option>
            {reasons.map((item) => <option key={item.code} value={item.code}>{item.label}</option>)}
          </select>
        </label>
        {reason === "other" && <label className="block text-sm font-semibold">
          Specify the reason
          <input name="customReason" className={inputClass} required maxLength={200} />
        </label>}
        <label className="block text-sm font-semibold">
          Explanation (20–2,000 characters)
          <textarea name="description" className={inputClass} rows={4} required minLength={20} maxLength={2000} />
        </label>
        <DisputeEvidenceUploader orderId={order.id} items={evidence} onChange={setEvidence} onBlockedChange={onBlockedChange} disabled={busy} />
        <p className="text-xs text-ink-secondary">
          Submitting a report does not automatically complete the order, release payment or issue a refund. An administrator will review your case.
        </p>
        <label className="flex items-start gap-2 text-sm">
          <input className="mt-1" type="checkbox" required /> I confirm this report is truthful.
        </label>
        {error && <p role="alert" className="text-sm text-[#B42318]">{error}</p>}
        <div className="flex justify-end gap-2">
          <button type="button" className={orderButton} disabled={busy} onClick={() => dialog.current?.close()}>Cancel</button>
          <button type="submit" disabled={busy || blocked} className="rounded-xl bg-[#B42318] px-4 py-2 text-sm font-bold text-white disabled:opacity-50">
            {busy ? "Submitting…" : "Submit Dispute"}
          </button>
        </div>
      </form>
    </dialog>
  </>;
}
