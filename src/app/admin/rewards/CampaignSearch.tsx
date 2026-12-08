"use client";

import { useRef, useState } from "react";
import { Search, X } from "lucide-react";
import styles from "@/components/rewards/rewards.module.css";
import { CampaignCard, type CampaignCardProps } from "./CampaignCard";

export function CampaignSearch({ cards }: { cards: CampaignCardProps[] }) {
  const [query, setQuery] = useState("");
  const input = useRef<HTMLInputElement>(null);
  const search = query.trim().toLowerCase();
  const amount = /^(?:rm\s*)?(\d+(?:\.\d{0,2})?)(?:\s+off)?$/.exec(search);
  const matches = cards.filter(({ campaign }) => {
    const type = campaign.points_cost === 0 ? "free claim free coupon" : "points redemption";
    return [campaign.name, type, campaign.status].some((field) => field.toLowerCase().includes(search))
      || (amount !== null && campaign.discount_sen / 100 === Number(amount[1]));
  });

  return (
    <>
      <div className="flex flex-wrap items-center gap-2 px-1">
        <div className="relative w-full max-w-xs">
          <Search size={16} className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-[var(--bu-ink-secondary)]" aria-hidden="true" />
          <input
            ref={input}
            type="search"
            aria-label="Search coupon campaigns"
            placeholder="Search campaigns..."
            value={query}
            onChange={(event) => setQuery(event.target.value)}
            className="h-11 w-full rounded-xl border border-[#E2DFEC] bg-white pl-9 pr-12 text-sm focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--bu-purple)] [&::-webkit-search-cancel-button]:hidden"
          />
          {query && (
            <button
              type="button"
              aria-label="Clear campaign search"
              className="absolute inset-y-0 right-0 grid w-11 place-items-center rounded-xl text-[var(--bu-ink-secondary)] hover:text-[var(--bu-purple)]"
              onClick={() => {
                setQuery("");
                input.current?.focus();
              }}
            >
              <X size={16} aria-hidden="true" />
            </button>
          )}
        </div>
        <span role="status" className="rounded-full border border-[#E5E5EA] bg-white px-2.5 py-1 text-xs font-semibold text-[var(--bu-ink-secondary)] tabular-nums">
          {search ? matches.length + " of " + cards.length : cards.length} {cards.length === 1 ? "campaign" : "campaigns"}
        </span>
      </div>
      {matches.length > 0 ? (
        <ul className="space-y-4">
          {matches.map((card) => <CampaignCard key={card.campaign.id} {...card} />)}
        </ul>
      ) : (
        <p className={styles.surface + " px-5 py-10 text-center text-sm text-[var(--bu-ink-secondary)]"}>
          No campaigns match your search.
        </p>
      )}
    </>
  );
}
