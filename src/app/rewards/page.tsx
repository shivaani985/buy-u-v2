import { randomUUID } from "node:crypto";
import type { Metadata } from "next";
import Link from "next/link";
import {
  ArrowDownLeft,
  ArrowUpRight,
  Coins,
  History,
  Info,
  ShieldCheck,
  ShoppingBag,
  Store,
  Ticket,
  WalletCards,
} from "lucide-react";
import { CouponVoucherCard } from "@/components/rewards/CouponVoucherCard";
import { RewardActionForm } from "@/components/rewards/RewardActionForm";
import { RewardPagination } from "@/components/rewards/RewardPagination";
import { RewardsSectionTabs, type RewardsTabId } from "@/components/rewards/RewardsSectionTabs";
import styles from "@/components/rewards/rewards.module.css";
import { evaluateBuyerEligibility } from "@/lib/buyer/validation";
import { formatSenToRm } from "@/lib/format";
import {
  formatRewardDate,
  LISTING_TYPES,
  REWARDS_PAGE_SIZE,
  rewardHistoryLabel,
  rewardsOffset,
  type CouponOffer,
  type MemberRewards,
} from "@/lib/rewards";
import { createSupabaseServerClient, getSessionSummary } from "@/lib/supabase/server";
import { issueRewardCoupon } from "./actions";

// UI: REWARDS BALANCE & COUPON REDEMPTION — Member points balance, history, and claim/redeem page (/rewards)
export const metadata: Metadata = { title: "My Rewards" };

const VOUCHER_STATUS_META = {
  available: { label: "Available", tone: "bg-[#E6F6F6] text-[#007375] border-[#B8E6E7]" },
  reserved: { label: "Reserved for checkout", tone: "bg-[#EBF3FA] text-[#14538A] border-[#C5DDF2]" },
  used: { label: "Used", tone: "bg-[#F3EEF9] text-[#4E2A84] border-[#DDD2EE]" },
  expired: { label: "Expired", tone: "bg-[#F5F5F7] text-[#6E6E73] border-[#E5E5EA]" },
  revoked: { label: "Revoked", tone: "bg-[#FDECEC] text-[#A61B1B] border-[#F6C4C4]" },
} as const;

function Offer({ offer, rewards }: { offer: CouponOffer; rewards: MemberRewards }) {
  const free = offer.points_cost === 0;
  const unavailable = !rewards.coupon_issuance
    ? "Coupon issuance is paused."
    : offer.availability === "account_limit"
      ? "You reached the claim limit for this campaign."
      : offer.availability === "unavailable"
        ? "This campaign has no coupons left."
        : !free && rewards.balance < offer.points_cost
          ? "Insufficient BU Points."
          : "";

  return (
    <CouponVoucherCard
      name={offer.name}
      description={offer.description}
      discountSen={offer.discount_sen}
      minimumSpendSen={offer.minimum_spend_sen}
      pointsCost={offer.points_cost}
      eligibleListingTypes={offer.eligible_listing_types}
      validityDays={offer.validity_days}
      endsAt={offer.ends_at}
      statusNote={unavailable || null}
      footer={
        <RewardActionForm
          action={issueRewardCoupon}
          disabled={Boolean(unavailable)}
          successLabel="Added to My Coupons"
          label={free ? "Claim free coupon" : "Redeem " + offer.points_cost.toLocaleString("en-MY") + " points"}
          confirmation={
            free
              ? "Add this coupon to My Coupons at no points cost."
              : "Spend " + offer.points_cost.toLocaleString("en-MY") + " BU Points to add this coupon to My Coupons."
          }
        >
          <input type="hidden" name="campaign" value={offer.id} />
          <input type="hidden" name="request" value={randomUUID()} />
          <input
            type="hidden"
            name="terms"
            value={JSON.stringify({
              discount_sen: offer.discount_sen,
              minimum_spend_sen: offer.minimum_spend_sen,
              points_cost: offer.points_cost,
              validity_days: offer.validity_days,
              eligible_listing_types: offer.eligible_listing_types,
              ends_at: offer.ends_at,
            })}
          />
        </RewardActionForm>
      }
    />
  );
}

function resolveInitialTab(query: Record<string, string | string[] | undefined>): RewardsTabId {
  const raw = typeof query.tab === "string" ? query.tab : "";
  if (raw === "wallet" || raw === "history" || raw === "catalogue") return raw;
  if (rewardsOffset(query.wallet) > 0) return "wallet";
  if (rewardsOffset(query.history) > 0) return "history";
  return "catalogue";
}

export default async function RewardsPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const [session, query] = await Promise.all([getSessionSummary(), searchParams]);
  const eligibility = evaluateBuyerEligibility(session);
  const offsets = {
    catalog: rewardsOffset(query.catalog),
    wallet: rewardsOffset(query.wallet),
    history: rewardsOffset(query.history),
  };
  const initialTab = resolveInitialTab(query);
  const db = eligibility.eligible ? await createSupabaseServerClient() : null;
  const response = await db?.rpc("get_my_rewards", {
    p_catalog_offset: offsets.catalog,
    p_wallet_offset: offsets.wallet,
    p_history_offset: offsets.history,
  });
  const rewards = !response?.error ? (response?.data as MemberRewards | undefined) : undefined;
  const campaigns = rewards?.campaigns.slice(0, REWARDS_PAGE_SIZE) ?? [];
  const walletItems = rewards?.wallet.slice(0, REWARDS_PAGE_SIZE) ?? [];
  const historyItems = rewards?.history.slice(0, REWARDS_PAGE_SIZE) ?? [];
  const isStudent = session.profile?.university_role === "student";

  const availabilityNotes: string[] = [];
  if (rewards) {
    if (!rewards.points_capture) availabilityNotes.push("Points earning is currently off.");
    if (!rewards.coupon_issuance) availabilityNotes.push("Coupon issuance is currently paused.");
    if (!rewards.discounted_checkout) availabilityNotes.push("Applying coupons at checkout is currently unavailable.");
  }

  return (
    <div className="mx-auto max-w-6xl px-4 py-8 sm:px-6 sm:py-10 lg:px-8">
      <header className="mb-6">
        <h1 className="text-[1.875rem] font-bold tracking-[-0.025em] text-[#1D1D1F] sm:text-[2.25rem]">
          My Rewards
        </h1>
        <p className="mt-1 text-sm text-[#6E6E73] sm:text-base">
          Earn BU Points on campus activity and redeem fixed-value coupons for eligible orders.
        </p>
      </header>

      {!eligibility.eligible ? (
        <section className={styles.surface + " p-5 sm:p-7"} aria-labelledby="rewards-access">
          <h2 id="rewards-access" className="text-xl font-semibold text-[#1D1D1F]">
            {session.isAuthenticated ? "Rewards requires a verified campus account" : "Sign in to view your rewards"}
          </h2>
          <p className="mt-2 text-sm text-[#6E6E73]">
            Rewards is available to active, verified UMS students and staff.
          </p>
          <Link
            className={styles.button + " mt-4"}
            href={session.isAuthenticated ? "/account" : "/login?next=%2Frewards"}
          >
            {session.isAuthenticated ? "View account" : "Sign in"}
          </Link>
        </section>
      ) : !rewards ? (
        <section className={styles.surface + " p-5 sm:p-7"} aria-labelledby="rewards-error">
          <h2 id="rewards-error" className="text-xl font-semibold text-[#1D1D1F]">
            Rewards couldn’t load
          </h2>
          <p className="mt-2 text-sm text-[#6E6E73]">
            Try again to see your current balance and coupons.
          </p>
          <Link href="/rewards" prefetch={false} className={styles.button + " mt-4"}>
            Retry
          </Link>
        </section>
      ) : (
        <>
          {/* Top Bento Row: Points Balance + Ways to Earn */}
          <div className="grid gap-4 lg:grid-cols-[minmax(0,0.95fr)_minmax(0,1.55fr)]">
            <section
              className="relative overflow-hidden rounded-2xl bg-[#4E2A84] p-5 text-white shadow-[0_2px_10px_rgba(78,42,132,0.18)] sm:p-6"
              aria-labelledby="reward-balance"
            >
              {/* Subtle branded coin emblem */}
              <svg
                aria-hidden="true"
                viewBox="0 0 120 120"
                className="pointer-events-none absolute -right-5 -top-5 h-32 w-32 opacity-15"
                fill="none"
              >
                <circle cx="60" cy="60" r="52" stroke="currentColor" strokeWidth="3" />
                <circle cx="60" cy="60" r="39" stroke="currentColor" strokeWidth="1.5" strokeDasharray="5 5" />
                <text x="60" y="69" textAnchor="middle" fill="currentColor" fontSize="26" fontWeight="700" fontFamily="system-ui">
                  BU
                </text>
              </svg>

              <div className="relative flex flex-wrap items-center justify-between gap-2">
                <h2 id="reward-balance" className="flex items-center gap-2 text-sm font-semibold text-white/90">
                  <Coins size={18} aria-hidden="true" />
                  <span>Available BU Points</span>
                </h2>
                <span
                  className={`inline-flex items-center gap-1.5 rounded-full px-2.5 py-0.5 text-xs font-semibold ${
                    rewards.points_capture
                      ? "bg-[#00A3A6]/25 text-[#CCF5F5]"
                      : "bg-white/15 text-white/85"
                  }`}
                >
                  <span
                    className={`h-1.5 w-1.5 rounded-full ${
                      rewards.points_capture ? "bg-[#5EEAD4]" : "bg-white/60"
                    }`}
                    aria-hidden="true"
                  />
                  {rewards.points_capture ? "Earning active" : "Earning off"}
                </span>
              </div>

              <div className="relative mt-4 flex items-baseline gap-2">
                <p className="break-words text-5xl font-bold tracking-[-0.035em] tabular-nums">
                  {rewards.balance.toLocaleString("en-MY")}
                </p>
                <span className="text-sm font-semibold text-white/75">pts</span>
              </div>

              <p className="relative mt-3 text-xs leading-relaxed text-white/85 sm:text-sm">
                {rewards.balance < 0
                  ? "Points redemption is unavailable until your balance recovers." +
                    (rewards.coupon_issuance ? " You can still claim eligible free coupons." : "")
                  : rewards.points_capture
                    ? "Redeem points for eligible fixed-value coupons below."
                    : "Your existing points, coupons, and history remain safely preserved."}
              </p>
            </section>

            <section className={styles.surface + " flex flex-col justify-between p-5 sm:p-6"} aria-labelledby="earn-rewards">
              <div>
                <div className="flex items-center justify-between gap-2">
                  <h2 id="earn-rewards" className="text-lg font-semibold text-[#1D1D1F]">
                    Ways to earn
                  </h2>
                  <span className="text-xs font-medium text-[#6E6E73]">
                    {isStudent ? "Student account" : "Staff account"}
                  </span>
                </div>
                <div className={`mt-3.5 grid gap-3 ${isStudent ? "sm:grid-cols-3" : "sm:grid-cols-2"}`}>
                  <div className="rounded-xl border border-[#EBEBF0] bg-[#F5F5F7]/65 p-3.5">
                    <span className="inline-flex h-8 w-8 items-center justify-center rounded-lg bg-[#E6F6F6] text-[#008386]">
                      <ShieldCheck size={17} aria-hidden="true" />
                    </span>
                    <p className="mt-2.5 text-xs font-semibold text-[#1D1D1F]">Verify UMS account</p>
                    <p className="mt-1 text-base font-bold text-[#4E2A84] tabular-nums">+20 points</p>
                    <p className="mt-0.5 text-[11px] text-[#6E6E73]">One-time award</p>
                  </div>
                  <div className="rounded-xl border border-[#EBEBF0] bg-[#F5F5F7]/65 p-3.5">
                    <span className="inline-flex h-8 w-8 items-center justify-center rounded-lg bg-[#EBF3FA] text-[#1D70B8]">
                      <ShoppingBag size={17} aria-hidden="true" />
                    </span>
                    <p className="mt-2.5 text-xs font-semibold text-[#1D1D1F]">Eligible completed purchase</p>
                    <p className="mt-1 text-base font-bold text-[#4E2A84] tabular-nums">+20 points</p>
                    <p className="mt-0.5 text-[11px] text-[#6E6E73]">Up to 5 daily</p>
                  </div>
                  {isStudent && (
                    <div className="rounded-xl border border-[#EBEBF0] bg-[#F5F5F7]/65 p-3.5">
                      <span className="inline-flex h-8 w-8 items-center justify-center rounded-lg bg-[#F3EEF9] text-[#4E2A84]">
                        <Store size={17} aria-hidden="true" />
                      </span>
                      <p className="mt-2.5 text-xs font-semibold text-[#1D1D1F]">Eligible completed sale</p>
                      <p className="mt-1 text-base font-bold text-[#4E2A84] tabular-nums">+25 points</p>
                      <p className="mt-0.5 text-[11px] text-[#6E6E73]">Up to 10 daily</p>
                    </div>
                  )}
                </div>
              </div>
              <p className="mt-3.5 text-xs leading-relaxed text-[#6E6E73]">
                Orders need at least <strong className="font-semibold text-[#1D1D1F]">RM 5.00</strong> in retained
                buyer-funded merchandise (excluding the RM 1.00 FPX fee and coupon discounts). Points post after
                verified fulfilment and settlement.
              </p>
            </section>
          </div>

          {/* Consolidated Availability Notice */}
          {availabilityNotes.length > 0 && (
            <div
              role="status"
              className="mt-4 flex items-start gap-2.5 rounded-xl border border-[#E5E5EA] bg-white px-4 py-3 text-xs text-[#4A4656] sm:text-sm"
            >
              <Info size={16} className="mt-0.5 shrink-0 text-[#1D70B8]" aria-hidden="true" />
              <p>
                {availabilityNotes.join(" ")} Your existing coupons and points history remain visible below.
              </p>
            </div>
          )}

          {/* Accessible Tabbed Navigation */}
          <RewardsSectionTabs
            initialTab={initialTab}
            catalogueCount={campaigns.length}
            walletCount={walletItems.length}
            historyCount={historyItems.length}
            cataloguePanel={
              <section id="coupon-catalogue" className="scroll-mt-28" aria-labelledby="available-coupons">
                <div className="flex flex-wrap items-baseline justify-between gap-2">
                  <h2 id="available-coupons" className="text-xl font-semibold tracking-tight text-[#1D1D1F]">
                    Available coupons
                  </h2>
                  <p className="text-xs text-[#6E6E73]">
                    Minimum spend applies to eligible merchandise before discounts (excludes FPX fee).
                  </p>
                </div>

                {([true, false] as const).map((free) => {
                  const offers = campaigns.filter((campaign) => (campaign.points_cost === 0) === free);
                  return (
                    <div key={String(free)} className="mt-5">
                      <h3 className="mb-3 flex items-center gap-2 text-sm font-semibold text-[#1D1D1F]">
                        <span
                          className={`h-2 w-2 rounded-full ${free ? "bg-[#00A3A6]" : "bg-[#4E2A84]"}`}
                          aria-hidden="true"
                        />
                        {free ? "Free Coupons" : "Redeem with BU Points"}
                      </h3>
                      {offers.length ? (
                        <div className="grid gap-4 md:grid-cols-2">
                          {offers.map((offer) => (
                            <Offer key={offer.id} offer={offer} rewards={rewards} />
                          ))}
                        </div>
                      ) : (
                        <div className={styles.surface + " flex items-center gap-3 p-4 text-sm text-[#6E6E73]"}>
                          <Ticket size={18} className="shrink-0 text-[#8E8E93]" aria-hidden="true" />
                          <span>No {free ? "free" : "points-funded"} coupons on this page.</span>
                        </div>
                      )}
                    </div>
                  );
                })}
                <RewardPagination
                  keyName="catalog"
                  offsets={offsets}
                  more={rewards.campaigns.length > REWARDS_PAGE_SIZE}
                  path="/rewards"
                  section="coupon-catalogue"
                  label="coupon catalogue"
                />
              </section>
            }
            walletPanel={
              <section id="my-coupons" className="scroll-mt-28" aria-labelledby="wallet-title">
                <div className="flex flex-wrap items-baseline justify-between gap-2">
                  <h2 id="wallet-title" className="flex items-center gap-2 text-xl font-semibold tracking-tight text-[#1D1D1F]">
                    <WalletCards size={20} className="text-[#4E2A84]" aria-hidden="true" />
                    <span>My Coupons</span>
                  </h2>
                  {!rewards.discounted_checkout && (
                    <span className="text-xs text-[#6E6E73]">Checkout redemption currently unavailable</span>
                  )}
                </div>

                {walletItems.length ? (
                  <ul className="mt-3.5 grid gap-3 md:grid-cols-2">
                    {walletItems.map((voucher) => {
                      const meta = voucher.awaiting_expiry
                        ? { label: "Expired · processing pending", tone: "bg-[#F5F5F7] text-[#6E6E73] border-[#E5E5EA]" }
                        : VOUCHER_STATUS_META[voucher.status];
                      return (
                        <li
                          key={voucher.id}
                          className="flex flex-col justify-between rounded-2xl border border-[#E5E5EA] bg-white p-4 shadow-[0_1px_2px_rgba(29,29,31,0.03)]"
                        >
                          <div className="flex items-start justify-between gap-3">
                            <div className="min-w-0">
                              <p className="text-lg font-bold text-[#1D1D1F] tabular-nums">
                                {formatSenToRm(voucher.discount_sen)} OFF
                              </p>
                              <p className="mt-0.5 text-xs font-medium text-[#4A4656] tabular-nums">
                                Min. spend {formatSenToRm(voucher.minimum_spend_sen)}
                              </p>
                            </div>
                            <span className={`shrink-0 rounded-full border px-2.5 py-0.5 text-xs font-semibold ${meta.tone}`}>
                              {meta.label}
                            </span>
                          </div>
                          <div className="mt-3 border-t border-dashed border-[#E5E5EA] pt-2.5 text-xs text-[#6E6E73]">
                            <p>{voucher.eligible_listing_types.map((kind) => LISTING_TYPES[kind]).join(" · ")}</p>
                            <p className="mt-1">
                              {voucher.status === "used" && voucher.used_at
                                ? "Used " + formatRewardDate(voucher.used_at)
                                : "Valid through " + formatRewardDate(voucher.expires_at)}
                            </p>
                          </div>
                        </li>
                      );
                    })}
                  </ul>
                ) : (
                  <div className={styles.surface + " mt-3.5 flex items-center gap-3 p-5 text-sm text-[#6E6E73]"}>
                    <WalletCards size={18} className="shrink-0 text-[#8E8E93]" aria-hidden="true" />
                    <span>
                      {offsets.wallet
                        ? "No more coupons on this page."
                        : "Coupons you redeem or claim will appear here."}
                    </span>
                  </div>
                )}
                <RewardPagination
                  keyName="wallet"
                  offsets={offsets}
                  more={rewards.wallet.length > REWARDS_PAGE_SIZE}
                  path="/rewards"
                  section="my-coupons"
                  label="wallet"
                />
              </section>
            }
            historyPanel={
              <section id="points-history" className="scroll-mt-28" aria-labelledby="history-title">
                <h2 id="history-title" className="flex items-center gap-2 text-xl font-semibold tracking-tight text-[#1D1D1F]">
                  <History size={20} className="text-[#4E2A84]" aria-hidden="true" />
                  <span>Points History</span>
                </h2>
                {historyItems.length ? (
                  <ul className={styles.surface + " mt-3.5 divide-y divide-[#EBEBF0]"}>
                    {historyItems.map((entry) => {
                      const positive = entry.points_delta > 0;
                      return (
                        <li key={entry.id} className="flex items-center justify-between gap-3 p-4">
                          <div className="flex min-w-0 items-center gap-3">
                            <span
                              className={`grid h-9 w-9 shrink-0 place-items-center rounded-xl ${
                                positive ? "bg-[#E6F6F6] text-[#008386]" : "bg-[#F5F5F7] text-[#6E6E73]"
                              }`}
                            >
                              {positive ? (
                                <ArrowDownLeft size={16} aria-hidden="true" />
                              ) : (
                                <ArrowUpRight size={16} aria-hidden="true" />
                              )}
                            </span>
                            <div className="min-w-0">
                              <p className="truncate text-sm font-semibold text-[#1D1D1F]">
                                {rewardHistoryLabel(entry)}
                              </p>
                              <time dateTime={entry.created_at} className="text-xs text-[#6E6E73]">
                                {formatRewardDate(entry.created_at)}
                              </time>
                            </div>
                          </div>
                          <span
                            className={`shrink-0 text-sm font-bold tabular-nums ${
                              positive ? "text-[#008386]" : "text-[#4E2A84]"
                            }`}
                          >
                            {positive ? "+" : ""}
                            {entry.points_delta.toLocaleString("en-MY")} pts
                          </span>
                        </li>
                      );
                    })}
                  </ul>
                ) : (
                  <div className={styles.surface + " mt-3.5 flex items-center gap-3 p-5 text-sm text-[#6E6E73]"}>
                    <History size={18} className="shrink-0 text-[#8E8E93]" aria-hidden="true" />
                    <span>
                      {offsets.history
                        ? "No more points history on this page."
                        : "Points activity appears here after Rewards points capture begins."}
                    </span>
                  </div>
                )}
                <RewardPagination
                  keyName="history"
                  offsets={offsets}
                  more={rewards.history.length > REWARDS_PAGE_SIZE}
                  path="/rewards"
                  section="points-history"
                  label="points history"
                />
              </section>
            }
          />
        </>
      )}
    </div>
  );
}
