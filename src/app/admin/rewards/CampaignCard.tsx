"use client";

import { useId, useState } from "react";
import Link from "next/link";
import { Calendar, ChevronDown, ChevronUp, Coins, Ticket } from "lucide-react";
import { formatSenToRm } from "@/lib/format";
import { formatRewardDate } from "@/lib/rewards";

const formatBudget = (sen: number) => (sen === 0 ? "RM 0.00" : formatSenToRm(sen));

const clampPercent = (numerator: number, denominator: number) => {
  if (!Number.isFinite(numerator) || !Number.isFinite(denominator) || denominator <= 0) {
    return 0;
  }
  return Math.max(0, Math.min(100, Math.round((numerator / denominator) * 100)));
};

export interface CampaignCardProps {
  campaign: {
    id: string;
    name: string;
    status: string;
    points_cost: number;
    discount_sen: number;
    minimum_spend_sen: number;
    issuance_limit: number;
    per_account_limit: number;
    budget_sen: number;
    starts_at: string;
    ends_at: string;
  };
  usage: {
    issued: number;
    available: number;
    reserved: number;
    used: number;
    expired: number;
    revoked: number;
    outstanding_sen: number;
    gross_consumed_sen: number;
    uncommitted_sen: number;
  };
  recoveredSen: number;
  netCostSen: number;
  statusStyle: string;
}

export function CampaignCard({
  campaign,
  usage,
  recoveredSen,
  netCostSen,
  statusStyle,
}: CampaignCardProps) {
  const [expanded, setExpanded] = useState(false);
  const detailsId = useId();

  const isFree = campaign.points_cost === 0;
  const pointsLabel = `${campaign.points_cost.toLocaleString("en-MY")} ${
    campaign.points_cost === 1 ? "point" : "points"
  }`;
  const unissued = Math.max(0, campaign.issuance_limit - usage.issued);
  const issuedPercent = clampPercent(usage.issued, campaign.issuance_limit);
  const remainingBudgetPercent = clampPercent(usage.uncommitted_sen, campaign.budget_sen);

  return (
    <li className="rounded-2xl border border-[#E5E5EA] bg-white p-4 shadow-[0_1px_2px_rgba(29,29,31,0.04)] sm:p-5">
      {/* Header */}
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="flex min-w-0 items-start gap-3">
          <span
            className={`grid h-10 w-10 shrink-0 place-items-center rounded-xl ${
              isFree ? "bg-[#E6F6F6] text-[#008386]" : "bg-[#F3EEF9] text-[#4E2A84]"
            }`}
          >
            {isFree ? <Ticket size={18} aria-hidden="true" /> : <Coins size={18} aria-hidden="true" />}
          </span>
          <div className="min-w-0">
            <div className="flex flex-wrap items-center gap-2">
              <h3 className="break-words text-base font-semibold text-[#1D1D1F]">{campaign.name}</h3>
              <span
                className={`rounded-full border px-2.5 py-0.5 text-xs font-semibold capitalize ${statusStyle}`}
              >
                {campaign.status}
              </span>
            </div>
            <p className={`mt-0.5 text-xs font-medium ${isFree ? "text-[#007375]" : "text-[#4E2A84]"}`}>
              {isFree ? "Free claim" : `Points redemption · ${pointsLabel}`}
            </p>
          </div>
        </div>

        {campaign.status !== "ended" && (
          <Link
            href={"/admin/rewards?edit=" + campaign.id + "#campaign-editor"}
            aria-label={"Edit " + campaign.name}
            className="inline-flex min-h-9 shrink-0 items-center justify-center rounded-xl border border-[#E5E5EA] bg-white px-3.5 text-xs font-semibold text-[#4E2A84] transition-colors hover:border-[#D4C7EB] hover:bg-[#FAF8FD]"
          >
            Edit campaign
          </Link>
        )}
      </div>

      {/* Coupon Offer */}
      <div className="mt-4">
        <p className="text-2xl font-extrabold tracking-[-0.02em] text-[#4E2A84] tabular-nums">
          {formatSenToRm(campaign.discount_sen)} OFF
        </p>
        <p className="mt-1 text-xs text-[#4A4656] tabular-nums">
          Min. spend {formatSenToRm(campaign.minimum_spend_sen)} · {campaign.per_account_limit}{" "}
          {campaign.per_account_limit === 1 ? "coupon" : "coupons"} per account
          {campaign.points_cost > 0 ? ` · ${pointsLabel}` : ""}
        </p>
      </div>

      {/* Campaign Performance */}
      <div className="mt-4 grid gap-3 sm:grid-cols-2">
        <div className="rounded-xl bg-[#F5F5F7]/80 p-3.5 tabular-nums">
          <p className="text-xs font-medium text-[#6E6E73]">Coupons issued</p>
          <p className="mt-1 text-lg font-bold text-[#1D1D1F]">
            {usage.issued.toLocaleString("en-MY")} / {campaign.issuance_limit.toLocaleString("en-MY")}
          </p>
          <div className="mt-2.5 h-1.5 w-full overflow-hidden rounded-full bg-[#E5DFF2]">
            <div
              className="h-full rounded-full bg-[#4E2A84] transition-[width]"
              style={{ width: `${issuedPercent}%` }}
            />
          </div>
          <p className="mt-2 text-xs text-[#6E6E73]">
            {unissued > 0 ? `${unissued.toLocaleString("en-MY")} unissued` : "Issuance limit reached"}
          </p>
        </div>

        <div className="rounded-xl bg-[#F5F5F7]/80 p-3.5 tabular-nums">
          <p className="text-xs font-medium text-[#6E6E73]">Remaining budget</p>
          <p className="mt-1 text-lg font-bold text-[#1D1D1F]">{formatBudget(usage.uncommitted_sen)}</p>
          <div className="mt-2.5 h-1.5 w-full overflow-hidden rounded-full bg-[#E5DFF2]">
            <div
              className="h-full rounded-full bg-[#008386] transition-[width]"
              style={{ width: `${remainingBudgetPercent}%` }}
            />
          </div>
          <p className="mt-2 text-xs text-[#6E6E73]">of {formatBudget(campaign.budget_sen)} budget</p>
        </div>
      </div>

      {/* Schedule & Outstanding Commitment */}
      <div className="mt-4 flex flex-wrap items-start justify-between gap-3">
        <div className="flex items-start gap-2 text-xs text-[#6E6E73] tabular-nums">
          <Calendar size={14} className="mt-0.5 shrink-0 text-[#6E6E73]" aria-hidden="true" />
          <div className="space-y-0.5">
            <p>Starts: {formatRewardDate(campaign.starts_at)}</p>
            <p>Ends: {formatRewardDate(campaign.ends_at)}</p>
          </div>
        </div>

        {usage.outstanding_sen > 0 && (
          <div className="inline-flex items-center rounded-xl border border-[#E5DFF2] bg-[#FAF8FD] px-3 py-1.5 text-xs font-semibold text-[#4E2A84] tabular-nums">
            Outstanding commitment: {formatBudget(usage.outstanding_sen)}
          </div>
        )}
      </div>

      {/* Expandable Details */}
      <div className="mt-4 border-t border-[#EFEFF4] pt-3">
        <button
          type="button"
          aria-expanded={expanded}
          aria-controls={detailsId}
          onClick={() => setExpanded((prev) => !prev)}
          className="flex w-full items-center justify-between py-0.5 text-xs font-semibold text-[#4E2A84] transition-colors hover:text-[#3A1E66]"
        >
          <span>{expanded ? "Hide details" : "View details"}</span>
          {expanded ? (
            <ChevronUp size={15} aria-hidden="true" />
          ) : (
            <ChevronDown size={15} aria-hidden="true" />
          )}
        </button>

        {expanded && (
          <div id={detailsId} className="mt-3 rounded-xl bg-[#FAFAFC] p-3.5 tabular-nums sm:p-4">
            <dl className={`grid grid-cols-2 gap-3 ${usage.revoked > 0 ? "sm:grid-cols-5" : "sm:grid-cols-4"}`}>
              <div>
                <dt className="text-xs text-[#6E6E73]">Available</dt>
                <dd className="mt-0.5 text-sm font-semibold text-[#1D1D1F]">
                  {usage.available.toLocaleString("en-MY")}
                </dd>
              </div>
              <div>
                <dt className="text-xs text-[#6E6E73]">Reserved</dt>
                <dd className="mt-0.5 text-sm font-semibold text-[#1D1D1F]">
                  {usage.reserved.toLocaleString("en-MY")}
                </dd>
              </div>
              <div>
                <dt className="text-xs text-[#6E6E73]">Used</dt>
                <dd className="mt-0.5 text-sm font-semibold text-[#1D1D1F]">
                  {usage.used.toLocaleString("en-MY")}
                </dd>
              </div>
              <div>
                <dt className="text-xs text-[#6E6E73]">Expired</dt>
                <dd className="mt-0.5 text-sm font-semibold text-[#1D1D1F]">
                  {usage.expired.toLocaleString("en-MY")}
                </dd>
              </div>
              {usage.revoked > 0 && (
                <div>
                  <dt className="text-xs text-[#6E6E73]">Revoked</dt>
                  <dd className="mt-0.5 text-sm font-semibold text-[#1D1D1F]">
                    {usage.revoked.toLocaleString("en-MY")}
                  </dd>
                </div>
              )}
            </dl>

            <div className="my-3 border-t border-[#EFEFF4]" />

            <dl className="grid grid-cols-1 gap-3 sm:grid-cols-3">
              <div>
                <dt className="text-xs text-[#6E6E73]">Discount funded</dt>
                <dd className="mt-0.5 text-sm font-semibold text-[#1D1D1F]">
                  {formatBudget(usage.gross_consumed_sen)}
                </dd>
              </div>
              <div>
                <dt className="text-xs text-[#6E6E73]">Recovered from refunds</dt>
                <dd className="mt-0.5 text-sm font-semibold text-[#1D1D1F]">
                  {formatBudget(recoveredSen)}
                </dd>
              </div>
              <div>
                <dt className="text-xs text-[#6E6E73]">Actual coupon cost</dt>
                <dd className="mt-0.5 text-sm font-semibold text-[#4E2A84]">
                  {formatBudget(netCostSen)}
                </dd>
              </div>
            </dl>
          </div>
        )}
      </div>
    </li>
  );
}
