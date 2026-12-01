"use client";

import { useEffect, useId, useRef } from "react";
import { AlertCircle, Ban, CheckCircle2, ShieldCheck, X } from "lucide-react";

interface MemberBlockDialogProps {
  open: boolean;
  mode: "block" | "unblock";
  memberName: string;
  busy?: boolean;
  error?: string | null;
  onCancel: () => void;
  onConfirm: () => void;
}

export function MemberBlockDialog({
  open,
  mode,
  memberName,
  busy = false,
  error = null,
  onCancel,
  onConfirm,
}: MemberBlockDialogProps) {
  const titleId = useId();
  const descId = useId();
  const cancelRef = useRef<HTMLButtonElement>(null);

  useEffect(() => {
    if (!open) return;
    cancelRef.current?.focus();
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape" && !busy) {
        event.preventDefault();
        onCancel();
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [open, busy, onCancel]);

  if (!open) return null;

  const isBlock = mode === "block";

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-[#14121A]/45 p-4 backdrop-blur-[2px]"
      role="dialog"
      aria-modal="true"
      aria-labelledby={titleId}
      aria-describedby={descId}
      onClick={(event) => {
        if (event.target === event.currentTarget && !busy) onCancel();
      }}
    >
      <div className="w-full max-w-[440px] rounded-[20px] border border-[#E2E0EB] bg-white p-6 shadow-[0_20px_48px_rgba(20,18,26,0.18)] transition-[opacity,transform] duration-200 ease-[cubic-bezier(0.23,1,0.32,1)] motion-reduce:transition-none">
        <div className="flex items-start justify-between gap-3">
          <div className="flex items-center gap-3">
            <span
              className={`flex h-10 w-10 shrink-0 items-center justify-center rounded-xl ${
                isBlock
                  ? "bg-[#FEF2F2] text-[#B42318]"
                  : "bg-[#DDF5F2] text-[#008386]"
              }`}
              aria-hidden="true"
            >
              {isBlock ? (
                <Ban className="h-5 w-5" strokeWidth={2} />
              ) : (
                <ShieldCheck className="h-5 w-5" strokeWidth={2} />
              )}
            </span>
            <div>
              <h3
                id={titleId}
                className="text-[16px] font-semibold leading-snug text-[#14121A]"
              >
                {isBlock ? `Block ${memberName}?` : `Unblock ${memberName}?`}
              </h3>
              <p className="mt-0.5 text-xs text-[#6B6779]">
                {isBlock
                  ? "Your block list stays private."
                  : "Normal marketplace interaction will be restored."}
              </p>
            </div>
          </div>

          <button
            type="button"
            disabled={busy}
            onClick={onCancel}
            aria-label="Close dialog"
            className="-mt-1 -mr-1 flex h-8 w-8 shrink-0 cursor-pointer items-center justify-center rounded-lg text-[#6B6779] transition-colors hover:bg-[#F0EEF3] hover:text-[#14121A] disabled:opacity-50"
          >
            <X className="h-4 w-4" aria-hidden="true" />
          </button>
        </div>

        <div id={descId} className="mt-4 space-y-2.5 text-[13.5px] leading-relaxed text-[#4A4656]">
          {isBlock ? (
            <>
              <p>What happens when you block this member:</p>
              <ul className="space-y-1.5 rounded-xl border border-[#ECEAF3] bg-[#F7F7F9] p-3.5 text-[13px] text-[#4A4656]">
                <li className="flex items-start gap-2">
                  <span className="mt-1.5 h-1.5 w-1.5 shrink-0 rounded-full bg-[#B42318]" aria-hidden="true" />
                  <span>
                    Restricts ordinary messaging, price offers, and new transactions between both of you.
                  </span>
                </li>
                <li className="flex items-start gap-2">
                  <span className="mt-1.5 h-1.5 w-1.5 shrink-0 rounded-full bg-[#4E2A84]" aria-hidden="true" />
                  <span>
                    Does not cancel existing orders or active disputes.
                  </span>
                </li>
                <li className="flex items-start gap-2">
                  <span className="mt-1.5 h-1.5 w-1.5 shrink-0 rounded-full bg-[#008386]" aria-hidden="true" />
                  <span>
                    Necessary communication for eligible existing paid orders remains available.
                  </span>
                </li>
              </ul>
            </>
          ) : (
            <div className="rounded-xl border border-[#ECEAF3] bg-[#F7F7F9] p-3.5 text-[13px] text-[#4A4656]">
              <p className="flex items-start gap-2">
                <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0 text-[#008386]" aria-hidden="true" />
                <span>
                  Unblocking lets you and <strong className="font-semibold text-[#14121A]">{memberName}</strong>{" "}
                  message, make offers, and transact again, unless the other member still has a block active.
                </span>
              </p>
            </div>
          )}
        </div>

        {error ? (
          <p
            role="alert"
            className="mt-3.5 flex items-center gap-2 rounded-xl border border-[#F9C6C2] bg-[#FEF2F2] px-3 py-2 text-xs font-medium text-[#B42318]"
          >
            <AlertCircle className="h-4 w-4 shrink-0" aria-hidden="true" />
            <span>{error}</span>
          </p>
        ) : null}

        <div className="mt-5 flex flex-wrap justify-end gap-2.5">
          <button
            ref={cancelRef}
            type="button"
            disabled={busy}
            onClick={onCancel}
            className="inline-flex min-h-10 cursor-pointer items-center justify-center rounded-xl border border-[#E2E0EB] bg-white px-4 text-sm font-semibold text-[#14121A] transition-colors hover:bg-[#F7F7F9] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#4E2A84] disabled:opacity-50"
          >
            Cancel
          </button>
          <button
            type="button"
            disabled={busy}
            onClick={onConfirm}
            className={`bu-press inline-flex min-h-10 cursor-pointer items-center justify-center rounded-xl px-4 text-sm font-semibold text-white transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 disabled:opacity-50 ${
              isBlock
                ? "bg-[#B42318] hover:bg-[#912018] focus-visible:outline-[#B42318]"
                : "bg-[#4E2A84] hover:bg-[#381C63] focus-visible:outline-[#4E2A84]"
            }`}
          >
            {busy
              ? isBlock
                ? "Blocking…"
                : "Unblocking…"
              : isBlock
                ? "Block Member"
                : "Unblock Member"}
          </button>
        </div>
      </div>
    </div>
  );
}
