"use client";

import { useState, useTransition } from "react";
import { Download } from "lucide-react";
import { useRouter } from "next/navigation";
import { AdminUnavailableState } from "@/components/admin/ui/AdminPrimitives";

export function AdminAnalyticsUnavailable() {
  const router = useRouter();
  const [retrying, startTransition] = useTransition();

  return (
    <div className="space-y-2">
      <AdminUnavailableState message="Analytics temporarily unavailable. We couldn't retrieve the complete data. Please try again." />
      <button
        type="button"
        disabled={retrying}
        onClick={() => startTransition(() => router.refresh())}
        className="rounded-lg border border-[#4E2A84] px-3 py-1.5 text-xs font-semibold text-[#4E2A84] hover:bg-[#EDE5F6]/60 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#4E2A84] disabled:opacity-50"
      >
        {retrying ? "Retrying…" : "Retry analytics"}
      </button>
    </div>
  );
}

export function AdminAnalyticsExport({ href, unavailable }: { href: string; unavailable: boolean }) {
  const [exporting, setExporting] = useState(false);
  const [error, setError] = useState(false);

  async function download() {
    setExporting(true);
    setError(false);
    try {
      const response = await fetch(href);
      const contentType = response.headers.get("content-type");
      const filename = response.headers.get("content-disposition")?.match(/^attachment; filename="([^"]+)"$/i)?.[1];
      if (!response.ok || !contentType?.startsWith("text/csv") || !filename) {
        setError(true);
        return;
      }

      const url = URL.createObjectURL(await response.blob());
      try {
        const link = document.createElement("a");
        link.href = url;
        link.download = filename;
        link.click();
      } finally {
        setTimeout(() => URL.revokeObjectURL(url), 0);
      }
    } catch {
      setError(true);
    } finally {
      setExporting(false);
    }
  }

  return (
    <div className="space-y-1">
      <button
        type="button"
        disabled={exporting || unavailable}
        onClick={download}
        className="inline-flex h-10 items-center gap-2 rounded-xl border border-[#4E2A84] bg-white px-4 text-[13px] font-semibold text-[#4E2A84] shadow-[0_1px_2px_rgba(20,18,26,0.03)] transition-colors duration-150 hover:bg-[#EDE5F6]/60 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#4E2A84] disabled:opacity-50"
      >
        <Download className="h-4 w-4" aria-hidden="true" />
        {exporting ? "Exporting…" : "Export Analytics"}
      </button>
      {error ? <p role="alert" className="text-xs text-[#B42318]">Analytics export failed. Please try again.</p> : null}
    </div>
  );
}
