"use client";

import { Download } from "lucide-react";
import { useSearchParams } from "next/navigation";

export type FinancialExportScope =
  | "overview"
  | "payments"
  | "refunds"
  | "withdrawals";

export function buildFinancialExportHref(input: {
  scope: FinancialExportScope;
  status?: string | null;
  q?: string | null;
}): string {
  const params = new URLSearchParams();
  params.set("scope", input.scope);
  const status = (input.status ?? "").trim();
  if (status && status !== "all") params.set("status", status);
  const q = (input.q ?? "").trim();
  if (q && input.scope === "payments") params.set("q", q);
  return `/api/admin/financials/export?${params.toString()}`;
}

export function AdminFinancialExportLink({
  scope,
  label = "Export CSV",
}: {
  scope: FinancialExportScope;
  label?: string;
}) {
  const searchParams = useSearchParams();
  const href = buildFinancialExportHref({
    scope,
    status: scope === "overview" ? null : searchParams.get("status"),
    q: scope === "payments" ? searchParams.get("q") : null,
  });

  return (
    <a
      href={href}
      className="inline-flex items-center gap-1.5 rounded-xl border border-[#4E2A84] bg-white px-3.5 py-2 text-xs font-bold text-[#4E2A84] transition-colors hover:bg-[#F5F1FB]"
    >
      <Download className="h-3.5 w-3.5" aria-hidden="true" />
      <span>{label}</span>
    </a>
  );
}
