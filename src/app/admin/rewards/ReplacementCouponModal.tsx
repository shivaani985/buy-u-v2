"use client";

import { useEffect, useRef, useState } from "react";
import { RefreshCw, ShieldCheck, X } from "lucide-react";
import { RewardActionForm } from "@/components/rewards/RewardActionForm";
import styles from "@/components/rewards/rewards.module.css";
import { issueReplacementCoupon } from "./actions";

export function ReplacementCouponModal({ requestId }: { requestId: string }) {
  const [open, setOpen] = useState(false);
  const dialogRef = useRef<HTMLDialogElement>(null);

  useEffect(() => {
    const dialog = dialogRef.current;
    if (!dialog) return;
    if (open && !dialog.open) {
      dialog.showModal();
    } else if (!open && dialog.open) {
      dialog.close();
    }
  }, [open]);

  return (
    <>
      <button
        type="button"
        onClick={() => setOpen(true)}
        className={styles.secondary}
      >
        <RefreshCw size={15} aria-hidden="true" />
        Issue replacement coupon
      </button>

      <dialog
        ref={dialogRef}
        onClose={() => setOpen(false)}
        onCancel={() => setOpen(false)}
        aria-labelledby="replacement-dialog-title"
        className="m-auto w-[min(92vw,34rem)] rounded-2xl border border-[#E5E5EA] bg-white p-0 text-[#1D1D1F] shadow-[0_20px_50px_rgba(29,29,31,0.18)] backdrop:bg-[#1D1D1F]/40 backdrop:backdrop-blur-[2px]"
      >
        <div className="flex items-start justify-between gap-3 border-b border-[#EFEFF4] px-5 py-4">
          <div>
            <h3 id="replacement-dialog-title" className="text-base font-semibold tracking-[-0.015em] text-[#1D1D1F]">
              Issue exceptional replacement coupon
            </h3>
            <p className="mt-0.5 text-xs text-[#6E6E73]">
              One-time, zero-points replacement using fresh campaign budget.
            </p>
          </div>
          <button
            type="button"
            onClick={() => setOpen(false)}
            aria-label="Close replacement coupon dialog"
            className="grid h-8 w-8 shrink-0 place-items-center rounded-lg text-[#6E6E73] transition-colors hover:bg-[#F5F5F7] hover:text-[#1D1D1F]"
          >
            <X size={17} aria-hidden="true" />
          </button>
        </div>

        <div className="space-y-4 px-5 py-4">
          <div className="rounded-xl border border-[#E5E5EA] bg-[#F5F5F7]/70 p-3.5 text-xs text-[#4A4656]">
            <p className="mb-1.5 flex items-center gap-1.5 font-semibold text-[#1D1D1F]">
              <ShieldCheck size={14} className="text-[#4E2A84]" aria-hidden="true" />
              Eligibility requirements
            </p>
            <ul className="list-disc space-y-1 pl-4">
              <li>Original voucher must be in <strong className="font-semibold text-[#1D1D1F]">consumed</strong> state.</li>
              <li>Original paid checkout must be <strong className="font-semibold text-[#1D1D1F]">fully financially resolved</strong>.</li>
              <li>Campaign must have available budget and issuance capacity; maximum one replacement per voucher.</li>
            </ul>
          </div>

          <RewardActionForm
            action={issueReplacementCoupon}
            label="Issue replacement coupon"
            confirmation="Issue a fresh replacement coupon using active campaign budget and record the audit reason."
          >
            <input type="hidden" name="request" value={requestId} />
            <label className="block text-sm font-medium text-[#1D1D1F]">
              Original consumed voucher ID
              <input
                name="original_voucher_id"
                className={styles.control}
                placeholder="Paste voucher UUID"
                required
                spellCheck={false}
                maxLength={36}
              />
            </label>
            <label className="block text-sm font-medium text-[#1D1D1F]">
              Audit reason
              <textarea
                name="reason"
                className={styles.control}
                rows={2}
                placeholder="Explain why this exceptional replacement is authorised"
                maxLength={500}
                required
              />
            </label>
          </RewardActionForm>
        </div>
      </dialog>
    </>
  );
}
