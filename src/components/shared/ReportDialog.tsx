"use client";

import { useEffect, useId, useRef, useState, type FormEvent } from "react";
import { AlertCircle, CheckCircle2, Flag, ShieldCheck, X } from "lucide-react";
import { submitReportAction } from "@/app/marketplace-actions";
import { REPORT_REASONS } from "@/lib/marketplace/phase8";

export type ReportTargetKind = "listing" | "user" | "free_notice";

interface ReportDialogProps {
  open: boolean;
  targetKind: ReportTargetKind;
  targetId: string;
  targetLabel: string;
  onClose: () => void;
  onSubmitted?: (result: { reference?: string; message: string }) => void;
}

const TARGET_META: Record<
  ReportTargetKind,
  { badge: string; heading: string; placeholder: string }
> = {
  listing: {
    badge: "Listing",
    heading: "Report Listing",
    placeholder:
      "Describe why this listing violates Buy-U marketplace guidelines (min. 10 characters)…",
  },
  user: {
    badge: "Seller",
    heading: "Report Seller",
    placeholder:
      "Describe the policy concern regarding this seller clearly (min. 10 characters)…",
  },
  free_notice: {
    badge: "Free Item",
    heading: "Report Free Item",
    placeholder:
      "Describe why this Free Items post violates community guidelines (min. 10 characters)…",
  },
};

const MIN_EXPLANATION_CHARS = 10;
const MAX_EXPLANATION_CHARS = 1500;

export function ReportDialog({
  open,
  targetKind,
  targetId,
  targetLabel,
  onClose,
  onSubmitted,
}: ReportDialogProps) {
  const titleId = useId();
  const reasonId = useId();
  const explanationId = useId();
  const selectRef = useRef<HTMLSelectElement>(null);
  const doneRef = useRef<HTMLButtonElement>(null);
  const pendingRef = useRef(false);

  const [reason, setReason] = useState<string>(REPORT_REASONS[0]);
  const [explanation, setExplanation] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [submitted, setSubmitted] = useState<{
    reference?: string;
    message: string;
  } | null>(null);

  // Reset local form state whenever dialog opens for a target
  useEffect(() => {
    if (!open) return;
    setReason(REPORT_REASONS[0]);
    setExplanation("");
    setError(null);
    setSubmitted(null);
    setBusy(false);
    pendingRef.current = false;
  }, [open, targetId, targetKind]);

  // Focus management & Escape to close
  useEffect(() => {
    if (!open) return;
    if (submitted) {
      doneRef.current?.focus();
    } else {
      selectRef.current?.focus();
    }
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape" && !busy) {
        event.preventDefault();
        onClose();
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [open, busy, submitted, onClose]);

  if (!open) return null;

  const meta = TARGET_META[targetKind];
  const trimmedLength = explanation.trim().length;
  const charCount = explanation.length;
  const canSubmit = !busy && trimmedLength >= MIN_EXPLANATION_CHARS;

  async function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (pendingRef.current) return;

    const cleanExplanation = explanation.trim();
    if (cleanExplanation.length < MIN_EXPLANATION_CHARS) {
      setError(
        `Please enter at least ${MIN_EXPLANATION_CHARS} characters so moderators have enough context.`
      );
      return;
    }
    if (cleanExplanation.length > MAX_EXPLANATION_CHARS) {
      setError(`Explanation must be ${MAX_EXPLANATION_CHARS} characters or fewer.`);
      return;
    }

    pendingRef.current = true;
    setBusy(true);
    setError(null);

    try {
      const result = await submitReportAction({
        targetKind,
        targetId,
        reason,
        explanation: cleanExplanation,
      });
      if (!result.ok) {
        setError(result.message);
        return;
      }
      const successPayload = {
        reference: result.reference,
        message: result.message,
      };
      setSubmitted(successPayload);
      onSubmitted?.(successPayload);
    } catch {
      setError("Could not submit report right now. Please try again.");
    } finally {
      pendingRef.current = false;
      setBusy(false);
    }
  }

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-[#14121A]/45 p-4 backdrop-blur-[2px]"
      role="dialog"
      aria-modal="true"
      aria-labelledby={titleId}
      onClick={(event) => {
        if (event.target === event.currentTarget && !busy) onClose();
      }}
    >
      <div className="w-full max-w-[480px] rounded-[20px] border border-[#E2E0EB] bg-white p-6 shadow-[0_20px_48px_rgba(20,18,26,0.18)] transition-[opacity,transform] duration-200 ease-[cubic-bezier(0.23,1,0.32,1)] motion-reduce:transition-none">
        <div className="flex items-start justify-between gap-3">
          <div className="flex items-start gap-3 min-w-0">
            <span
              className={`flex h-10 w-10 shrink-0 items-center justify-center rounded-xl ${
                submitted
                  ? "bg-[#ECFDF3] text-[#027A48]"
                  : "bg-[#FEF2F2] text-[#B42318]"
              }`}
              aria-hidden="true"
            >
              {submitted ? (
                <CheckCircle2 className="h-5 w-5" strokeWidth={2} />
              ) : (
                <Flag className="h-5 w-5" strokeWidth={2} />
              )}
            </span>
            <div className="min-w-0">
              <div className="flex flex-wrap items-center gap-2">
                <h3
                  id={titleId}
                  className="text-[16px] font-semibold leading-snug text-[#14121A]"
                >
                  {submitted ? "Report Received" : meta.heading}
                </h3>
                <span className="rounded-full bg-[#F0EEF3] px-2 py-0.5 text-[11px] font-semibold text-[#4A4656]">
                  {meta.badge}
                </span>
              </div>
              <p className="mt-0.5 truncate text-xs text-[#6B6779]" title={targetLabel}>
                {targetLabel}
              </p>
            </div>
          </div>

          <button
            type="button"
            disabled={busy}
            onClick={onClose}
            aria-label="Close report dialog"
            className="-mt-1 -mr-1 flex h-8 w-8 shrink-0 cursor-pointer items-center justify-center rounded-lg text-[#6B6779] transition-colors hover:bg-[#F0EEF3] hover:text-[#14121A] disabled:opacity-50"
          >
            <X className="h-4 w-4" aria-hidden="true" />
          </button>
        </div>

        {submitted ? (
          <div className="mt-5 space-y-4">
            <div
              role="status"
              className="rounded-2xl border border-[#B8E3E4] bg-[#ECFDF3] p-4 text-sm text-[#027A48]"
            >
              <p className="font-semibold">{submitted.message}</p>
              {submitted.reference ? (
                <p className="mt-2 text-xs text-[#006A6D]">
                  Reference code:{" "}
                  <span className="rounded bg-white px-2 py-0.5 font-mono font-bold text-[#14121A]">
                    {submitted.reference}
                  </span>
                </p>
              ) : null}
            </div>

            <p className="flex items-start gap-2 text-xs leading-relaxed text-[#6B6779]">
              <ShieldCheck className="mt-0.5 h-4 w-4 shrink-0 text-[#4E2A84]" aria-hidden="true" />
              <span>
                Buy-U moderators review reports privately. Your identity is not disclosed to the reported member.
              </span>
            </p>

            <div className="flex justify-end pt-1">
              <button
                ref={doneRef}
                type="button"
                onClick={onClose}
                className="bu-press inline-flex min-h-10 cursor-pointer items-center justify-center rounded-xl bg-[#4E2A84] px-5 text-sm font-semibold text-white transition-colors hover:bg-[#381C63] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#4E2A84]"
              >
                Done
              </button>
            </div>
          </div>
        ) : (
          <form onSubmit={handleSubmit} className="mt-5 space-y-4">
            {error ? (
              <p
                role="alert"
                className="flex items-start gap-2 rounded-xl border border-[#F9C6C2] bg-[#FEF2F2] px-3.5 py-2.5 text-xs font-semibold text-[#B42318]"
              >
                <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
                <span>{error}</span>
              </p>
            ) : null}

            <div className="space-y-1.5">
              <label
                htmlFor={reasonId}
                className="block text-sm font-semibold text-[#14121A]"
              >
                Reason <span className="text-[#B42318]">*</span>
              </label>
              <select
                ref={selectRef}
                id={reasonId}
                value={reason}
                disabled={busy}
                onChange={(event) => setReason(event.target.value)}
                className="w-full rounded-xl border border-[#DFDCE8] bg-white px-3.5 py-2.5 text-sm text-[#14121A] transition-colors focus:border-[#4E2A84] focus:outline-none focus-visible:ring-2 focus-visible:ring-[#4E2A84]/25 disabled:bg-[#F7F7F9]"
              >
                {REPORT_REASONS.map((option) => (
                  <option key={option} value={option}>
                    {option}
                  </option>
                ))}
              </select>
            </div>

            <div className="space-y-1.5">
              <div className="flex items-center justify-between gap-2">
                <label
                  htmlFor={explanationId}
                  className="block text-sm font-semibold text-[#14121A]"
                >
                  Explanation <span className="text-[#B42318]">*</span>
                </label>
                <span
                  className={`text-[11.5px] tabular-nums ${
                    trimmedLength > 0 && trimmedLength < MIN_EXPLANATION_CHARS
                      ? "font-semibold text-[#B54708]"
                      : "text-[#6B6779]"
                  }`}
                >
                  {charCount}/{MAX_EXPLANATION_CHARS}
                </span>
              </div>
              <textarea
                id={explanationId}
                required
                minLength={MIN_EXPLANATION_CHARS}
                maxLength={MAX_EXPLANATION_CHARS}
                rows={4}
                disabled={busy}
                value={explanation}
                onChange={(event) => {
                  setExplanation(event.target.value);
                  if (error) setError(null);
                }}
                placeholder={meta.placeholder}
                className="w-full resize-y rounded-xl border border-[#DFDCE8] bg-white px-3.5 py-2.5 text-sm text-[#14121A] placeholder:text-[#8E899E] transition-colors focus:border-[#4E2A84] focus:outline-none focus-visible:ring-2 focus-visible:ring-[#4E2A84]/25 disabled:bg-[#F7F7F9]"
              />
              <p className="text-[11.5px] text-[#6B6779]">
                Minimum {MIN_EXPLANATION_CHARS} characters. Reports are reviewed privately by Buy-U moderators.
              </p>
            </div>

            <div className="flex flex-wrap justify-end gap-2.5 border-t border-[#ECEAF3] pt-4">
              <button
                type="button"
                disabled={busy}
                onClick={onClose}
                className="inline-flex min-h-10 cursor-pointer items-center justify-center rounded-xl border border-[#E2E0EB] bg-white px-4 text-sm font-semibold text-[#14121A] transition-colors hover:bg-[#F7F7F9] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#4E2A84] disabled:opacity-50"
              >
                Cancel
              </button>
              <button
                type="submit"
                disabled={!canSubmit}
                className="bu-press inline-flex min-h-10 cursor-pointer items-center justify-center rounded-xl bg-[#B42318] px-4 text-sm font-semibold text-white transition-colors hover:bg-[#912018] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#B42318] disabled:cursor-not-allowed disabled:opacity-50"
              >
                {busy ? "Submitting…" : "Submit Report"}
              </button>
            </div>
          </form>
        )}
      </div>
    </div>
  );
}
