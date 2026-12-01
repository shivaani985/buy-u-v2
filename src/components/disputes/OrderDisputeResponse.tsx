"use client";

import { useState, type FormEvent } from "react";
import { useRouter } from "next/navigation";
import { submitDisputeResponseAction } from "@/app/disputes/actions";
import { DisputeEvidenceUploader, useEvidenceSubmission, type UploadedEvidenceItem } from "./DisputeEvidenceUploader";
import { orderButton } from "@/components/orders/OrderDisplay";
import type { OrderDisputeSummaryView } from "@/lib/disputes/data";

export function OrderDisputeResponse({ dispute }: { dispute: OrderDisputeSummaryView }) {
  const router = useRouter();
  const [evidence, setEvidence] = useState<UploadedEvidenceItem[]>(() => dispute.buyerEvidence.map(({ path, url }) => ({ path, previewUrl: url, submitted: true })));
  const { busy, blocked, start, finish, onBlockedChange } = useEvidenceSubmission();
  const [message, setMessage] = useState<{ ok: boolean; text: string } | null>(null);

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!start()) return;
    const response = String(new FormData(event.currentTarget).get("response") ?? "");
    try {
      const result = await submitDisputeResponseAction({
        disputeId: dispute.id, orderId: dispute.orderId, response,
        evidencePaths: evidence.map((item) => item.path),
      });
      setMessage({ ok: result.ok, text: result.message });
      if (result.ok) {
        setEvidence((items) => items.map((item) => ({ ...item, submitted: true })));
        router.refresh();
      }
    } catch {
      setMessage({ ok: false, text: "Could not save your response. Please try again." });
    } finally {
      finish();
    }
  }

  return <form onSubmit={submit} className="space-y-3 border-t border-border-crisp bg-[#FAF9FC] px-5 py-4">
    <label className="block text-sm font-bold">
      {dispute.buyerResponse ? "Update Your Explanation & Evidence" : "Submit Your Explanation & Supporting Evidence"}
      <textarea name="response" rows={3} minLength={10} maxLength={2000} required defaultValue={dispute.buyerResponse ?? ""}
        className="mt-1 block w-full rounded-xl border border-border-crisp bg-white px-3 py-2 text-sm" />
    </label>
    <DisputeEvidenceUploader orderId={dispute.orderId} items={evidence} onChange={setEvidence} onBlockedChange={onBlockedChange} disabled={busy} />
    {message && <p role={message.ok ? "status" : "alert"} className="text-sm">{message.text}</p>}
    <button className={orderButton} type="submit" disabled={busy || blocked}>{busy ? "Saving…" : "Save Response"}</button>
  </form>;
}
