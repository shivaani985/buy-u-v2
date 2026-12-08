"use client";

import { useState, type ReactNode } from "react";
import { SlidersHorizontal, Ticket } from "lucide-react";

type RewardsTab = "campaigns" | "operations";

export function RewardsWorkspaceTabs({
  campaigns,
  operations,
  pendingLateReviews,
}: {
  campaigns: ReactNode;
  operations: ReactNode;
  pendingLateReviews: number;
}) {
  const [tab, setTab] = useState<RewardsTab>("campaigns");

  return (
    <div className="space-y-4">
      <div
        role="tablist"
        aria-label="Rewards workspace sections"
        className="grid grid-cols-2 gap-1.5 rounded-2xl border border-[#E5E5EA] bg-white p-1.5 shadow-[0_1px_2px_rgba(29,29,31,0.04)]"
      >
        <button
          type="button"
          role="tab"
          id="rewards-tab-campaigns"
          aria-selected={tab === "campaigns"}
          aria-controls="rewards-panel-campaigns"
          onClick={() => setTab("campaigns")}
          className={`inline-flex min-h-10 cursor-pointer items-center justify-center gap-2 rounded-xl px-4 text-sm transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#4E2A84] ${
            tab === "campaigns"
              ? "bg-[#F3EEF9] font-semibold text-[#4E2A84]"
              : "font-medium text-[#4A4656] hover:bg-[#F5F5F7] hover:text-[#1D1D1F]"
          }`}
        >
          <Ticket size={16} aria-hidden="true" />
          <span>Campaigns</span>
        </button>

        <button
          type="button"
          role="tab"
          id="rewards-tab-operations"
          aria-selected={tab === "operations"}
          aria-controls="rewards-panel-operations"
          onClick={() => setTab("operations")}
          className={`inline-flex min-h-10 cursor-pointer items-center justify-center gap-2 rounded-xl px-4 text-sm transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#4E2A84] ${
            tab === "operations"
              ? "bg-[#F3EEF9] font-semibold text-[#4E2A84]"
              : "font-medium text-[#4A4656] hover:bg-[#F5F5F7] hover:text-[#1D1D1F]"
          }`}
        >
          <SlidersHorizontal size={16} aria-hidden="true" />
          <span>Operations</span>
          {pendingLateReviews > 0 ? (
            <span className="rounded-full bg-[#FEF7E6] px-2 py-0.5 text-[11px] font-bold text-[#9A5B00] tabular-nums">
              {pendingLateReviews}
            </span>
          ) : null}
        </button>
      </div>

      {/* Keep both panels mounted so switching tabs never discards unsaved inputs */}
      <div
        id="rewards-panel-campaigns"
        role="tabpanel"
        aria-labelledby="rewards-tab-campaigns"
        hidden={tab !== "campaigns"}
        className={tab !== "campaigns" ? "hidden" : undefined}
      >
        {campaigns}
      </div>

      <div
        id="rewards-panel-operations"
        role="tabpanel"
        aria-labelledby="rewards-tab-operations"
        hidden={tab !== "operations"}
        className={tab !== "operations" ? "hidden" : "space-y-6"}
      >
        {operations}
      </div>
    </div>
  );
}
