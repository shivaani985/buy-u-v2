"use client";

import { ChevronLeft, ChevronRight } from "lucide-react";

export function AdminPaginationBar({
  page,
  totalPages,
  totalCount,
  pageSize,
  onPageChange,
}: {
  page: number;
  totalPages: number;
  totalCount: number;
  pageSize: number;
  onPageChange: (nextPage: number) => void;
}) {
  if (totalCount === 0) return null;
  const from = (page - 1) * pageSize + 1;
  const to = Math.min(page * pageSize, totalCount);

  return (
    <div className="flex flex-wrap items-center justify-between gap-2 border-t border-[#ECEAF3] bg-[#FAF9FC] px-4 py-2.5 text-[11px] text-[#6B6779]">
      <span>
        Showing <strong className="text-[#14121A]">{from}–{to}</strong> of{" "}
        <strong className="text-[#14121A]">{totalCount}</strong>
      </span>
      <div className="flex items-center gap-1.5">
        <button
          type="button"
          disabled={page <= 1}
          onClick={() => onPageChange(page - 1)}
          className="inline-flex items-center gap-0.5 rounded-lg border border-[#E2DFEC] bg-white px-2.5 py-1 font-bold text-[#4A4656] hover:bg-[#F5F4F8] disabled:opacity-40"
        >
          <ChevronLeft className="h-3.5 w-3.5" aria-hidden="true" />
          Prev
        </button>
        <span className="px-2 font-bold text-[#14121A]">
          {page} / {totalPages}
        </span>
        <button
          type="button"
          disabled={page >= totalPages}
          onClick={() => onPageChange(page + 1)}
          className="inline-flex items-center gap-0.5 rounded-lg border border-[#E2DFEC] bg-white px-2.5 py-1 font-bold text-[#4A4656] hover:bg-[#F5F4F8] disabled:opacity-40"
        >
          Next
          <ChevronRight className="h-3.5 w-3.5" aria-hidden="true" />
        </button>
      </div>
    </div>
  );
}
