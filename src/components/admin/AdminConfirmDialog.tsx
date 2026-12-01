"use client";

import { useEffect, useRef, useState } from "react";
import { AlertTriangle, X } from "lucide-react";

export interface AdminConfirmDialogProps {
  open: boolean;
  title: string;
  description: string;
  confirmLabel: string;
  tone?: "danger" | "primary";
  requireReason?: boolean;
  reasonLabel?: string;
  reasonPlaceholder?: string;
  minReasonLength?: number;
  initialReason?: string;
  pending?: boolean;
  onConfirm: (reason: string) => void | Promise<void>;
  onCancel: () => void;
}

export function AdminConfirmDialog({
  open,
  title,
  description,
  confirmLabel,
  tone = "primary",
  requireReason = false,
  reasonLabel = "Reason (required, min 5 characters)",
  reasonPlaceholder = "Enter a clear administrative reason...",
  minReasonLength = 5,
  initialReason = "",
  pending = false,
  onConfirm,
  onCancel,
}: AdminConfirmDialogProps) {
  const [reason, setReason] = useState(initialReason);
  const [error, setError] = useState<string | null>(null);
  const inputRef = useRef<HTMLTextAreaElement | null>(null);

  useEffect(() => {
    if (!open) return;
    function onKeyDown(e: KeyboardEvent) {
      if (e.key === "Escape" && !pending) onCancel();
    }
    window.addEventListener("keydown", onKeyDown);
    if (requireReason) {
      requestAnimationFrame(() => inputRef.current?.focus());
    }
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [open, pending, onCancel, requireReason]);

  if (!open) return null;

  const trimmed = reason.trim();
  const reasonInvalid = requireReason && trimmed.length < minReasonLength;

  function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    if (pending) return;
    if (reasonInvalid) {
      setError(`Please enter at least ${minReasonLength} characters.`);
      return;
    }
    setError(null);
    void onConfirm(trimmed);
  }

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/45 p-4"
      role="dialog"
      aria-modal="true"
      aria-labelledby="admin-confirm-title"
      onClick={(e) => {
        if (e.target === e.currentTarget && !pending) onCancel();
      }}
    >
      <div className="w-full max-w-md rounded-2xl border border-[#E6E3EE] bg-white p-5 shadow-xl">
        <div className="flex items-start justify-between gap-3">
          <div className="flex items-center gap-2">
            <AlertTriangle
              className={`h-4 w-4 shrink-0 ${
                tone === "danger" ? "text-[#B42318]" : "text-[#4E2A84]"
              }`}
              aria-hidden="true"
            />
            <h3
              id="admin-confirm-title"
              className="text-sm font-extrabold text-[#14121A]"
            >
              {title}
            </h3>
          </div>
          <button
            type="button"
            disabled={pending}
            onClick={onCancel}
            aria-label="Close confirmation dialog"
            className="rounded-lg p-1 text-[#6B6779] hover:bg-[#F5F4F8] hover:text-[#14121A] disabled:opacity-50"
          >
            <X className="h-4 w-4" aria-hidden="true" />
          </button>
        </div>

        <p className="mt-2 text-xs leading-relaxed text-[#4A4656]">{description}</p>

        <form onSubmit={handleSubmit} className="mt-4 space-y-3">
          {requireReason ? (
            <div>
              <label
                htmlFor="admin-confirm-reason"
                className="block text-[11px] font-bold text-[#14121A]"
              >
                {reasonLabel}
              </label>
              <textarea
                ref={inputRef}
                id="admin-confirm-reason"
                rows={3}
                value={reason}
                disabled={pending}
                onChange={(e) => {
                  setReason(e.target.value);
                  if (error) setError(null);
                }}
                placeholder={reasonPlaceholder}
                className="mt-1.5 w-full rounded-xl border border-[#E2DFEC] bg-[#FAF9FC] px-3 py-2 text-xs text-[#14121A] focus:border-[#4E2A84] focus:bg-white focus:outline-none"
              />
              {error ? (
                <p role="alert" className="mt-1 text-[11px] font-semibold text-[#B42318]">
                  {error}
                </p>
              ) : null}
            </div>
          ) : null}

          <div className="flex items-center justify-end gap-2 pt-1">
            <button
              type="button"
              disabled={pending}
              onClick={onCancel}
              className="rounded-xl border border-[#E2DFEC] bg-white px-3.5 py-2 text-xs font-bold text-[#4A4656] hover:bg-[#F5F4F8] disabled:opacity-50"
            >
              Cancel
            </button>
            <button
              type="submit"
              disabled={pending || reasonInvalid}
              className={`rounded-xl px-4 py-2 text-xs font-bold text-white disabled:opacity-50 ${
                tone === "danger"
                  ? "bg-[#B42318] hover:bg-[#912018]"
                  : "bg-[#4E2A84] hover:bg-[#3D2069]"
              }`}
            >
              {pending ? "Processing..." : confirmLabel}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}
