"use client";

import { useRef, useState } from "react";
import { ImagePlus, Loader2, X } from "lucide-react";
import {
  MAX_DISPUTE_EVIDENCE_FILES,
  validateDisputeEvidenceFileMeta,
} from "@/lib/disputes/validation";

export interface UploadedEvidenceItem {
  path: string;
  previewUrl: string;
  submitted?: boolean;
}

export function useEvidenceSubmission() {
  const locked = useRef(false);
  const evidenceBlocked = useRef(false);
  const [busy, setBusy] = useState(false);
  const [blocked, setBlocked] = useState(false);
  return {
    busy, blocked,
    onBlockedChange(value: boolean) {
      evidenceBlocked.current = value;
      setBlocked(value);
    },
    start() {
      if (locked.current || evidenceBlocked.current) return false;
      locked.current = true;
      setBusy(true);
      return true;
    },
    finish() {
      locked.current = false;
      setBusy(false);
    },
  };
}

interface DisputeEvidenceUploaderProps {
  orderId: string;
  items: UploadedEvidenceItem[];
  onChange: (next: UploadedEvidenceItem[]) => void;
  onBlockedChange: (blocked: boolean) => void;
  disabled?: boolean;
}

export function DisputeEvidenceUploader({
  orderId,
  items,
  onChange,
  onBlockedChange,
  disabled = false,
}: DisputeEvidenceUploaderProps) {
  const [uploading, setUploading] = useState(false);
  const uploadingRef = useRef(false);
  const [error, setError] = useState<string | null>(null);
  const [failures, setFailures] = useState<Array<{ file: File; message: string }>>([]);

  async function handleFiles(files: File[]) {
    if (disabled || uploadingRef.current || files.length === 0) return;
    setError(null);

    const remaining = MAX_DISPUTE_EVIDENCE_FILES - items.length;
    if (remaining <= 0) {
      setError(`Maximum ${MAX_DISPUTE_EVIDENCE_FILES} supporting images allowed.`);
      return;
    }

    if (files.length > remaining) setError(`Only ${remaining} remaining image slots were used.`);
    uploadingRef.current = true;
    onBlockedChange(true);
    setUploading(true);
    const next = [...items];
    const failed: typeof failures = [];

    try {
      for (const file of files.slice(0, remaining)) {
        const metaCheck = validateDisputeEvidenceFileMeta({
          type: file.type,
          size: file.size,
        });
        if (!metaCheck.ok) {
          failed.push({ file, message: metaCheck.error || "Invalid image file." });
          continue;
        }

        const fd = new FormData();
        fd.append("orderId", orderId);
        fd.append("file", file);

        try {
          const res = await fetch("/api/disputes/evidence", {
            method: "POST",
            body: fd,
          });
          const json = (await res.json().catch(() => null)) as {
            ok?: boolean;
            path?: string;
            previewUrl?: string;
            error?: string;
          } | null;

          if (!res.ok || !json?.ok || !json.path || !json.previewUrl) {
            failed.push({ file, message: json?.error || "Could not upload image." });
            continue;
          }

          next.push({ path: json.path, previewUrl: json.previewUrl });
        } catch {
          failed.push({ file, message: "Network error while uploading evidence image." });
        }
      }
      onChange(next);
    } finally {
      setFailures(failed);
      uploadingRef.current = false;
      setUploading(false);
      onBlockedChange(failed.length > 0);
    }
  }

  function removeFailure(index: number) {
    const remaining = failures.filter((_, i) => i !== index);
    setFailures(remaining);
    onBlockedChange(remaining.length > 0);
  }

  return (
    <div className="space-y-2">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <span className="text-xs font-bold text-[#14121A]">
          Supporting Photos ({items.length}/{MAX_DISPUTE_EVIDENCE_FILES})
        </span>
        <span className="text-[11px] text-[#6B6779]">
          Private · JPG/PNG/WebP · Max 5 MB each
        </span>
      </div>

      <div className="flex flex-wrap items-center gap-2.5">
        {items.map((item) => (
          <div key={item.path}>
            <div
              className="relative h-16 w-16 overflow-hidden rounded-xl border border-[#E6E3EE] bg-[#FAF9FC]"
            >
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img
                src={item.previewUrl}
                alt="Dispute evidence"
                className="h-full w-full object-cover"
              />
              {!disabled && !uploading ? (
                <button
                  type="button"
                  aria-label="Remove evidence image"
                  onClick={() =>
                    onChange(items.filter((i) => i.path !== item.path))
                  }
                  className="absolute right-1 top-1 flex h-7 w-7 items-center justify-center rounded-full bg-black/70 text-white hover:bg-black"
                >
                  <X className="h-3 w-3" />
                </button>
              ) : null}
            </div>
            <span className="text-[11px] text-[#6B6779]">{item.submitted ? "Submitted" : "Staged"}</span>
          </div>
        ))}

        {items.length < MAX_DISPUTE_EVIDENCE_FILES && !disabled && failures.length === 0 ? (
          <label className="flex h-16 w-16 cursor-pointer flex-col items-center justify-center rounded-xl border border-dashed border-[#C7C0DB] bg-[#FAF9FC] text-[#4E2A84] transition hover:border-[#4E2A84] hover:bg-[#F3EEFA] focus-within:ring-2 focus-within:ring-[#4E2A84]">
            {uploading ? (
              <Loader2 className="h-4 w-4 animate-spin" />
            ) : (
              <>
                <ImagePlus className="h-4 w-4" aria-hidden="true" />
                <span className="mt-0.5 text-[10px] font-bold">Add</span>
              </>
            )}
            <input
              type="file"
              aria-label="Add supporting photos"
              accept="image/jpeg,image/png,image/webp"
              multiple
              disabled={uploading || disabled}
              onChange={(e) => {
                void handleFiles(Array.from(e.target.files ?? []));
                e.target.value = "";
              }}
              className="sr-only"
            />
          </label>
        ) : null}
      </div>

      {uploading && <p role="status" className="text-xs">Uploading evidence…</p>}
      {!uploading && failures.length > 0 && <div role="alert" className="space-y-1 text-xs text-[#B42318]">
        {failures.map(({ file, message }, index) => <div key={`${file.name}-${index}`} className="flex flex-wrap items-center gap-2">
          <span className="break-all">{file.name} — {message}</span>
          <button type="button" className="min-h-6 underline" onClick={() => removeFailure(index)}>Remove failed photo</button>
        </div>)}
        <button type="button" className="min-h-6 font-semibold underline" onClick={() => void handleFiles(failures.map(({ file }) => file))}>Retry failed uploads</button>
      </div>}

      {error ? (
        <p role="alert" className="text-xs font-semibold text-[#B42318]">
          {error}
        </p>
      ) : null}
    </div>
  );
}
