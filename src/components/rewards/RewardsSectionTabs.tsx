"use client";

import { useState, type KeyboardEvent, type ReactNode } from "react";
import { History, Ticket, WalletCards } from "lucide-react";

export type RewardsTabId = "catalogue" | "wallet" | "history";

interface RewardsSectionTabsProps {
  initialTab: RewardsTabId;
  catalogueCount: number;
  walletCount: number;
  historyCount: number;
  cataloguePanel: ReactNode;
  walletPanel: ReactNode;
  historyPanel: ReactNode;
}

const TABS: Array<{ id: RewardsTabId; label: string; icon: "ticket" | "wallet" | "history" }> = [
  { id: "catalogue", label: "Redeem & Claim", icon: "ticket" },
  { id: "wallet", label: "My Coupons", icon: "wallet" },
  { id: "history", label: "Points History", icon: "history" },
];

export function RewardsSectionTabs({
  initialTab,
  catalogueCount,
  walletCount,
  historyCount,
  cataloguePanel,
  walletPanel,
  historyPanel,
}: RewardsSectionTabsProps) {
  const [active, setActive] = useState<RewardsTabId>(initialTab);

  const counts: Record<RewardsTabId, number> = {
    catalogue: catalogueCount,
    wallet: walletCount,
    history: historyCount,
  };

  function handleKeyDown(event: KeyboardEvent<HTMLButtonElement>, index: number) {
    let nextIndex: number | null = null;
    if (event.key === "ArrowRight") nextIndex = (index + 1) % TABS.length;
    else if (event.key === "ArrowLeft") nextIndex = (index - 1 + TABS.length) % TABS.length;
    else if (event.key === "Home") nextIndex = 0;
    else if (event.key === "End") nextIndex = TABS.length - 1;
    if (nextIndex === null) return;
    event.preventDefault();
    const nextTab = TABS[nextIndex];
    if (!nextTab) return;
    setActive(nextTab.id);
    document.getElementById(`rewards-tab-${nextTab.id}`)?.focus();
  }

  return (
    <div className="mt-6">
      <div
        role="tablist"
        aria-label="Rewards sections"
        className="inline-flex w-full flex-wrap gap-1.5 rounded-2xl border border-[#E5E5EA] bg-[#F5F5F7] p-1.5 sm:w-auto"
      >
        {TABS.map((tab, index) => {
          const isSelected = active === tab.id;
          return (
            <button
              key={tab.id}
              id={`rewards-tab-${tab.id}`}
              type="button"
              role="tab"
              aria-selected={isSelected}
              aria-controls={`rewards-panel-${tab.id}`}
              tabIndex={isSelected ? 0 : -1}
              onClick={() => setActive(tab.id)}
              onKeyDown={(e) => handleKeyDown(e, index)}
              className={`inline-flex min-h-[40px] flex-1 items-center justify-center gap-2 rounded-xl px-4 py-2 text-sm font-semibold transition focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#4E2A84] sm:flex-none ${
                isSelected
                  ? "bg-white text-[#4E2A84] shadow-[0_1px_3px_rgba(29,29,31,0.08)]"
                  : "text-[#6E6E73] hover:text-[#1D1D1F]"
              }`}
            >
              {tab.icon === "ticket" ? (
                <Ticket size={16} aria-hidden="true" />
              ) : tab.icon === "wallet" ? (
                <WalletCards size={16} aria-hidden="true" />
              ) : (
                <History size={16} aria-hidden="true" />
              )}
              <span>{tab.label}</span>
              <span
                className={`rounded-full px-2 py-0.5 text-xs tabular-nums ${
                  isSelected ? "bg-[#F3EEF9] text-[#4E2A84]" : "bg-white/70 text-[#6E6E73]"
                }`}
              >
                {counts[tab.id]}
              </span>
            </button>
          );
        })}
      </div>

      <div className="mt-5">
        <div
          id="rewards-panel-catalogue"
          role="tabpanel"
          aria-labelledby="rewards-tab-catalogue"
          hidden={active !== "catalogue"}
        >
          {cataloguePanel}
        </div>
        <div
          id="rewards-panel-wallet"
          role="tabpanel"
          aria-labelledby="rewards-tab-wallet"
          hidden={active !== "wallet"}
        >
          {walletPanel}
        </div>
        <div
          id="rewards-panel-history"
          role="tabpanel"
          aria-labelledby="rewards-tab-history"
          hidden={active !== "history"}
        >
          {historyPanel}
        </div>
      </div>
    </div>
  );
}
