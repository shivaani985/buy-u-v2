import { randomUUID } from "node:crypto";
import type { Metadata } from "next";
import Link from "next/link";
import {
  Activity,
  AlertTriangle,
  Banknote,
  CheckCircle2,
  CirclePlus,
  Coins,
  Lock,
  PiggyBank,
  ShieldAlert,
  Ticket,
  TrendingDown,
  Wallet,
} from "lucide-react";
import { AdminAccessDenied } from "@/components/admin/ui/AdminAccessDenied";
import { AdminPageHeader } from "@/components/admin/ui/AdminPrimitives";
import { RewardActionForm } from "@/components/rewards/RewardActionForm";
import styles from "@/components/rewards/rewards.module.css";
import { requireActiveAdminSession } from "@/lib/admin/route-data";
import { formatSenToRm } from "@/lib/format";
import {
  type AdminCampaign,
  type AdminSubsidyReportRow,
  type CouponPreset,
  type RewardsAudit,
} from "@/lib/rewards";
import { createSupabaseServerClient } from "@/lib/supabase/server";
import { getServerServiceClient } from "@/lib/supabase/service";
import { adjustPoints, resolveLatePaymentCoupon } from "./actions";
import { CampaignSearch } from "./CampaignSearch";
import { CampaignEditor } from "./CampaignEditor";
import { ReplacementCouponModal } from "./ReplacementCouponModal";
import { RewardsWorkspaceTabs } from "./RewardsWorkspaceTabs";

export const dynamic = "force-dynamic";

export const metadata: Metadata = { title: "Rewards — Admin Console" };

const formatBudget = (sen: number) => (sen === 0 ? "RM 0.00" : formatSenToRm(sen));

interface RewardsOpsHealth {
  policy?: {
    points_capture?: boolean;
    coupon_issuance?: boolean;
    discounted_checkout?: boolean;
  } | null;
  active_sandbox_allowlist?: number;
}

const CAMPAIGN_STATUS_STYLES: Record<string, string> = {
  active: "border-[#B8E6E7] bg-[#E6F6F6] text-[#007375]",
  scheduled: "border-[#C7DEF3] bg-[#EDF5FC] text-[#1D70B8]",
  draft: "border-[#E5E5EA] bg-[#F5F5F7] text-[#4A4656]",
  paused: "border-[#F3D9A4] bg-[#FEF7E6] text-[#9A5B00]",
  ended: "border-[#E5E5EA] bg-[#F5F5F7] text-[#6E6E73]",
};

function PolicyPill({ label, enabled }: { label: string; enabled: boolean | undefined }) {
  const isAvailable = typeof enabled === "boolean";
  const dotClass = !isAvailable
    ? "bg-[#98989F]"
    : enabled
      ? "bg-[#00A3A6]"
      : "bg-[#98989F]";
  return (
    <span className="inline-flex items-center gap-1.5 text-xs text-[#4A4656]">
      <span className={`h-2 w-2 rounded-full ${dotClass}`} aria-hidden="true" />
      <span>{label}:</span>
      <strong className="font-semibold text-[#1D1D1F]">
        {!isAvailable ? "Unavailable" : enabled ? "On" : "Off"}
      </strong>
    </span>
  );
}

export default async function AdminRewardsPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const auth = await requireActiveAdminSession();
  if (!auth.authorized) return <AdminAccessDenied />;
  const query = await searchParams;
  const client = await createSupabaseServerClient();
  const serviceClient = getServerServiceClient();

  const [campaignResult, auditResult, presetResult, subsidyResult, lateReviewResult, opsHealthResult] = client
    ? await Promise.all([
        client.rpc("admin_reward_coupon_campaigns"),
        client.rpc("admin_reward_audit", { p_offset: 0 }),
        query.edit === "new" ? client.rpc("reward_coupon_presets") : Promise.resolve(null),
        client.rpc("admin_reward_subsidy_report"),
        client.rpc("admin_get_late_payment_reviews"),
        serviceClient ? serviceClient.rpc("get_rewards_ops_health") : Promise.resolve(null),
      ])
    : [null, null, null, null, null, null];

  const rows = !campaignResult?.error ? (campaignResult?.data as AdminCampaign[] | undefined) : undefined;
  const subsidyRows = !subsidyResult?.error
    ? ((subsidyResult?.data as AdminSubsidyReportRow[] | undefined) ?? [])
    : [];
  const lateReviewError = !client || Boolean(lateReviewResult?.error) || !Array.isArray(lateReviewResult?.data);
  const lateReviews =
    !lateReviewError && Array.isArray(lateReviewResult?.data)
      ? (lateReviewResult.data as Array<{
          checkout_session_id: string;
          checkout_code: string;
          transaction_ref: string | null;
          total_paid_sen: number;
          discount_sen: number;
          voucher_id: string;
          verified_at: string | null;
        }>)
      : [];
  const opsHealth = !opsHealthResult?.error
    ? (opsHealthResult?.data as RewardsOpsHealth | undefined)
    : undefined;
  const subsidyByCampaign = new Map(subsidyRows.map((r) => [r.campaign_id, r]));
  const audit = !auditResult?.error ? (auditResult?.data as RewardsAudit | undefined) : undefined;
  const presets = !presetResult?.error ? ((presetResult?.data as CouponPreset[] | undefined) ?? []) : [];
  const selectedRow = rows?.find(({ campaign }) => campaign.id === query.edit);
  const edit = selectedRow && selectedRow.campaign.status !== "ended" ? selectedRow.campaign : undefined;
  const preset = presets.find((item) => String(item.discount_sen) === query.preset);

  const totals = rows?.reduce(
    (sum, row) => {
      const sub = subsidyByCampaign.get(row.campaign.id);
      const recovered = Number(sub?.recovered_subsidy_sen ?? 0);
      return {
        issued: sum.issued + row.issued,
        outstanding: sum.outstanding + row.outstanding_sen,
        grossConsumed: sum.grossConsumed + row.gross_consumed_sen,
        recovered: sum.recovered + recovered,
        netCost: sum.netCost + Math.max(0, row.gross_consumed_sen - recovered),
        remaining: sum.remaining + row.uncommitted_sen,
      };
    },
    { issued: 0, outstanding: 0, grossConsumed: 0, recovered: 0, netCost: 0, remaining: 0 }
  );

  const summaryCards = totals
    ? [
        {
          label: "Coupons issued",
          value: totals.issued.toLocaleString("en-MY"),
          note: "Total coupons issued",
          icon: Ticket,
          accent: "bg-[#F3EEF9] text-[#4E2A84]",
        },
        {
          label: "Outstanding commitment",
          value: formatBudget(totals.outstanding),
          note: "Available and reserved coupons",
          icon: Wallet,
          accent: "bg-[#F3EEF9] text-[#4E2A84]",
        },
        {
          label: "Actual coupon cost",
          value: formatBudget(totals.netCost),
          note: "After refund recovery",
          icon: TrendingDown,
          accent: "bg-[#F3EEF9] text-[#4E2A84]",
        },
        {
          label: "Uncommitted budget",
          value: formatBudget(totals.remaining),
          note: "Across existing campaigns",
          icon: PiggyBank,
          accent: "bg-[#F3EEF9] text-[#4E2A84]",
        },
      ]
    : [];

  return (
    <div className="min-w-0 space-y-5">
      <AdminPageHeader
        title="Rewards"
        subtitle="Manage reward points and coupon campaigns."
        actions={
          rows && (
            <Link className={styles.button} href="/admin/rewards?edit=new#campaign-editor">
              <CirclePlus size={17} aria-hidden="true" /> Create campaign
            </Link>
          )
        }
      />

      {/* Compact Read-only System Status row */}
      <section
        aria-labelledby="system-status-heading"
        className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-[#E5E5EA] bg-white px-4 py-3 shadow-[0_1px_2px_rgba(29,29,31,0.04)] sm:px-5"
      >
        <div className="flex items-center gap-2">
          <Activity size={16} className="shrink-0 text-[#4E2A84]" aria-hidden="true" />
          <h2 id="system-status-heading" className="text-sm font-semibold text-[#1D1D1F]">
            System status
          </h2>
        </div>
        <div className="flex flex-wrap items-center gap-x-4 gap-y-1.5">
          <PolicyPill label="Points earning" enabled={opsHealth?.policy?.points_capture} />
          <PolicyPill label="Coupon issuance" enabled={opsHealth?.policy?.coupon_issuance} />
          <PolicyPill label="Discounted checkout" enabled={opsHealth?.policy?.discounted_checkout} />
          {typeof opsHealth?.active_sandbox_allowlist === "number" && opsHealth.active_sandbox_allowlist > 0 && (
            <span className="inline-flex items-center rounded-full border border-[#C7DEF3] bg-[#EDF5FC] px-2.5 py-0.5 text-xs font-semibold text-[#1D70B8]">
              Sandbox allowlist: {opsHealth.active_sandbox_allowlist}
            </span>
          )}
        </div>
      </section>

      {/* 4 Overview KPI Cards */}
      {totals && (
        <section aria-label="Rewards financial summary" className="grid grid-cols-2 gap-3 xl:grid-cols-4">
          {summaryCards.map((card) => {
            const Icon = card.icon;
            return (
              <div
                key={card.label}
                className="flex min-w-0 items-start justify-between gap-3 rounded-2xl border border-[#E5E5EA] bg-white p-4 shadow-[0_1px_2px_rgba(29,29,31,0.04)]"
              >
                <div className="min-w-0">
                  <p className="text-xs font-medium text-[#6E6E73]">{card.label}</p>
                  <p className="mt-1.5 text-2xl font-bold tracking-[-0.025em] text-[#1D1D1F] tabular-nums">
                    {card.value}
                  </p>
                  <p className="mt-1 text-xs text-[#6E6E73]">{card.note}</p>
                </div>
                <span className={`grid h-9 w-9 shrink-0 place-items-center rounded-xl ${card.accent}`}>
                  <Icon size={18} aria-hidden="true" />
                </span>
              </div>
            );
          })}
        </section>
      )}

      {/* Campaign editor */}
      {rows && (query.edit === "new" || edit) && (
        <CampaignEditor
          key={edit?.id ?? preset?.name ?? "new"}
          campaign={edit}
          usage={edit ? selectedRow : undefined}
          preset={preset}
          presets={presets}
        />
      )}
      {rows && typeof query.edit === "string" && query.edit !== "new" && !edit && (
        <p role="status" className="rounded-xl border border-[#E5E5EA] bg-white px-4 py-3 text-sm text-[#6E6E73]">
          This campaign is unavailable for editing.
        </p>
      )}

      <RewardsWorkspaceTabs
        pendingLateReviews={lateReviewError ? 0 : lateReviews.length}
        campaigns={
          /* Campaign management */
          <section
            id="campaigns"
            className="scroll-mt-24 space-y-3"
            aria-labelledby="campaigns-heading"
          >
            <div className="flex flex-wrap items-center justify-between gap-2 px-1">
              <div>
                <h2 id="campaigns-heading" className="text-base font-semibold tracking-[-0.015em] text-[#1D1D1F]">
                  Coupon campaigns
                </h2>
                <p className="text-xs text-[#6E6E73]">
                  Active, scheduled, draft, paused, and ended Buy-U voucher campaigns.
                </p>
              </div>
            </div>

            {!rows ? (
              <div className={styles.surface}>
                <p className="p-4 text-sm text-[var(--bu-danger)] sm:px-5" role="status">
                  Campaigns couldn’t load.{" "}
                  <Link className="underline" href="/admin/rewards" prefetch={false}>
                    Retry
                  </Link>
                </p>
              </div>
            ) : !rows.length ? (
              <div className={styles.surface + " flex flex-col items-center justify-center px-5 py-10 text-center"}>
                <span className="grid h-11 w-11 place-items-center rounded-2xl bg-[#F3EEF9] text-[#4E2A84]">
                  <Ticket size={20} aria-hidden="true" />
                </span>
                <p className="mt-3 text-sm font-semibold text-[#1D1D1F]">No coupon campaigns yet</p>
                <p className="mt-1 max-w-md text-xs text-[#6E6E73]">
                  Create a draft campaign to configure discount terms, budget caps, issuance limits, and schedule before activation.
                </p>
                <Link
                  className={styles.button + " mt-4"}
                  href="/admin/rewards?edit=new#campaign-editor"
                >
                  <CirclePlus size={16} aria-hidden="true" /> Create draft campaign
                </Link>
              </div>
            ) : (
              <CampaignSearch
                cards={rows.map(({ campaign: c, ...usage }) => {
                  const statusStyle =
                    CAMPAIGN_STATUS_STYLES[c.status] ?? "border-[#E5E5EA] bg-[#F5F5F7] text-[#4A4656]";
                  const sub = subsidyByCampaign.get(c.id);
                  const recovered = Number(sub?.recovered_subsidy_sen ?? 0);
                  const netCost = Number(sub?.net_subsidy_cost_sen ?? Math.max(0, usage.gross_consumed_sen - recovered));
                  return { campaign: c, usage, recoveredSen: recovered, netCostSen: netCost, statusStyle };
                })}
              />
            )}
          </section>
        }
        operations={
          <>
            {/* Conditional Late-Payment Warning (top of Operations when pending > 0) */}
            {!lateReviewError && lateReviews.length > 0 && (
              <div
                role="alert"
                className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-[#F3D9A4] bg-[#FEF7E6] px-4 py-3 text-xs text-[#7A4700] sm:px-5"
              >
                <div className="flex items-start gap-2.5">
                  <AlertTriangle size={16} className="mt-0.5 shrink-0 text-[#9A5B00]" aria-hidden="true" />
                  <div>
                    <p className="font-semibold text-[#1D1D1F]">
                      {lateReviews.length === 1
                        ? "1 late-payment case requires review"
                        : `${lateReviews.length} late-payment cases require review`}
                    </p>
                    <p className="mt-0.5 text-[#7A4700]">
                      Review the unresolved coupon payment cases.
                    </p>
                  </div>
                </div>
                <a
                  href="#late-payment-reviews"
                  className="inline-flex min-h-8 items-center rounded-xl border border-[#E5C278] bg-white px-3 text-xs font-semibold text-[#7A4700] transition-colors hover:bg-[#FFFDF7]"
                >
                  Jump to reviews
                </a>
              </div>
            )}

            {/* Financial details (Discount funded, Recovered from refunds, Actual coupon cost) */}
            {totals && (
              <section
                aria-labelledby="financial-details-heading"
                className={styles.surface + " p-4 sm:p-5"}
              >
                <div className="flex items-start gap-3">
                  <span className="grid h-9 w-9 shrink-0 place-items-center rounded-xl bg-[#F3EEF9] text-[#4E2A84]">
                    <Banknote size={18} aria-hidden="true" />
                  </span>
                  <div>
                    <h2 id="financial-details-heading" className="text-base font-semibold text-[#1D1D1F]">
                      Financial details
                    </h2>
                    <p className="mt-0.5 text-xs text-[#6E6E73]">
                      Authoritative discount cost totals across all coupon campaigns.
                    </p>
                  </div>
                </div>
                <dl className="mt-4 grid gap-3 rounded-xl bg-[#F5F5F7]/75 p-3.5 text-sm tabular-nums sm:grid-cols-3">
                  <div>
                    <dt className="text-xs text-[#6E6E73]">Discount funded</dt>
                    <dd className="mt-1 font-semibold text-[#1D1D1F]">
                      {formatBudget(totals.grossConsumed)}
                    </dd>
                  </div>
                  <div>
                    <dt className="text-xs text-[#6E6E73]">Recovered from refunds</dt>
                    <dd className="mt-1 font-semibold text-[#1D1D1F]">
                      {formatBudget(totals.recovered)}
                    </dd>
                  </div>
                  <div>
                    <dt className="text-xs text-[#6E6E73]">Actual coupon cost</dt>
                    <dd className="mt-1 font-semibold text-[#4E2A84]">
                      {formatBudget(totals.netCost)}
                    </dd>
                  </div>
                </dl>
              </section>
            )}

            {/* Operational tools row: Points Correction & Exceptional Replacement */}
            <div className="grid gap-6 lg:grid-cols-2">
        <section
          id="points-correction"
          className={styles.surface + " p-4 sm:p-5"}
          aria-labelledby="correction-heading"
        >
          <div className="flex items-start gap-3">
            <span className="grid h-9 w-9 shrink-0 place-items-center rounded-xl bg-[#F3EEF9] text-[#4E2A84]">
              <Coins size={18} aria-hidden="true" />
            </span>
            <div className="min-w-0">
              <h2 id="correction-heading" className="text-base font-semibold text-[#1D1D1F]">
                Points correction
              </h2>
              <p className="mt-0.5 text-xs text-[#6E6E73]">
                Authorised manual credit or debit recorded in the Rewards audit ledger.
              </p>
            </div>
          </div>

          {audit?.corrections_enabled ? (
            <div className="mt-4">
              <RewardActionForm
                action={adjustPoints}
                label="Record correction"
                confirmation="Apply this signed points change and add the reason to the audit log."
              >
                <input type="hidden" name="request" value={randomUUID()} />
                <div className="grid gap-3 sm:grid-cols-2">
                  <label className="text-sm font-medium text-[#1D1D1F]">
                    Member ID
                    <input
                      name="member"
                      className={styles.control}
                      placeholder="Paste member UUID"
                      required
                      spellCheck={false}
                      maxLength={36}
                    />
                  </label>
                  <label className="text-sm font-medium text-[#1D1D1F]">
                    Points change
                    <input
                      type="number"
                      name="delta"
                      className={styles.control}
                      placeholder="e.g. 50 or -50"
                      min={-2147483647}
                      max={2147483647}
                      required
                    />
                  </label>
                </div>
                <label className="block text-sm font-medium text-[#1D1D1F]">
                  Audit reason
                  <textarea name="reason" className={styles.control} rows={2} maxLength={500} required />
                </label>
              </RewardActionForm>
            </div>
          ) : (
            <div className="mt-4 flex items-start gap-2.5 rounded-xl border border-[#E5E5EA] bg-[#F5F5F7]/80 p-3.5 text-xs text-[#4A4656]">
              <Lock size={15} className="mt-0.5 shrink-0 text-[#6E6E73]" aria-hidden="true" />
              <p>
                {audit
                  ? "Points corrections become available after Stage 1 Rewards activation establishes the immutable points cutoff."
                  : "Correction availability couldn’t be verified."}
              </p>
            </div>
          )}
        </section>

        <section
          id="coupon-replacement"
          className={styles.surface + " flex flex-col justify-between p-4 sm:p-5"}
          aria-labelledby="replacement-heading"
        >
          <div>
            <div className="flex items-start gap-3">
              <span className="grid h-9 w-9 shrink-0 place-items-center rounded-xl bg-[#EDF5FC] text-[#1D70B8]">
                <ShieldAlert size={18} aria-hidden="true" />
              </span>
              <div className="min-w-0">
                <h2 id="replacement-heading" className="text-base font-semibold text-[#1D1D1F]">
                  Exceptional replacement coupon
                </h2>
                <p className="mt-0.5 text-xs text-[#6E6E73]">
                  Issue a one-time, zero-points replacement for a consumed voucher after its original paid checkout is fully financially resolved.
                </p>
              </div>
            </div>
            <p className="mt-3 rounded-xl border border-[#E5E5EA] bg-[#F5F5F7]/80 p-3.5 text-xs leading-relaxed text-[#4A4656]">
              Consumes fresh campaign budget, respects active campaign issuance limits, and writes a permanent audit log entry.
            </p>
          </div>
          <div className="mt-4">
            <ReplacementCouponModal requestId={randomUUID()} />
          </div>
        </section>
      </div>

      {/* Late-payment coupon reviews (conditional presentation) */}
      {lateReviewError ? (
        <section
          id="late-payment-reviews"
          className={styles.surface + " p-4 sm:p-5"}
          aria-labelledby="late-reviews-heading"
        >
          <p id="late-reviews-heading" className="text-sm font-semibold text-[#1D1D1F]">
            Late-payment coupon reviews
          </p>
          <p className="mt-1 text-sm text-[var(--bu-danger)]" role="status">
            Late-payment reviews couldn’t load.{" "}
            <Link className="underline" href="/admin/rewards" prefetch={false}>
              Retry
            </Link>
          </p>
        </section>
      ) : lateReviews.length === 0 ? (
        <p className="flex items-center gap-2 px-1 text-xs font-medium text-[#6E6E73]">
          <CheckCircle2 size={14} className="shrink-0 text-[#008386]" aria-hidden="true" />
          <span>No pending late-payment reviews</span>
        </p>
      ) : (
        <section
          id="late-payment-reviews"
          className={styles.surface + " p-4 sm:p-5"}
          aria-labelledby="late-reviews-heading"
        >
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-start gap-3">
              <span className="grid h-9 w-9 shrink-0 place-items-center rounded-xl bg-[#FEF7E6] text-[#9A5B00]">
                <AlertTriangle size={18} aria-hidden="true" />
              </span>
              <div>
                <h2 id="late-reviews-heading" className="text-base font-semibold text-[#1D1D1F]">
                  Late-payment coupon reviews ({lateReviews.length})
                </h2>
                <p className="mt-0.5 text-xs text-[#6E6E73]">
                  Expired or cancelled checkouts that received a verified late FPX payment while holding a reserved coupon.
                </p>
              </div>
            </div>
          </div>

          <ul className="mt-4 divide-y divide-[#EFEFF4] border-t border-[#EFEFF4]">
            {lateReviews.map((item) => (
              <li key={item.checkout_session_id} className="py-4 first:pt-3 last:pb-0">
                <p className="text-sm font-semibold text-[#1D1D1F] tabular-nums">
                  {item.checkout_code} · Paid {formatBudget(item.total_paid_sen)} (Coupon{" "}
                  {formatBudget(item.discount_sen)}) · Ref {item.transaction_ref ?? "—"}
                </p>
                <div className="mt-3">
                  <RewardActionForm
                    action={resolveLatePaymentCoupon}
                    label="Resolve late payment"
                    confirmation="Record server-verified late-payment resolution evidence and update the reserved coupon."
                  >
                    <input type="hidden" name="checkout_session_id" value={item.checkout_session_id} />
                    <div className="grid gap-3 sm:grid-cols-2">
                      <label className="text-sm font-medium text-[#1D1D1F]">
                        Resolution path
                        <select
                          name="resolution"
                          className={styles.control}
                          defaultValue="refunded_late_payment"
                        >
                          <option value="refunded_late_payment">
                            Simulated refund &amp; release/expire coupon
                          </option>
                          <option value="accepted_settlement">
                            Accepted paid settlement &amp; consume coupon
                          </option>
                        </select>
                      </label>
                      <label className="text-sm font-medium text-[#1D1D1F]">
                        Audit reason
                        <input name="reason" className={styles.control} maxLength={500} required />
                      </label>
                    </div>
                  </RewardActionForm>
                </div>
              </li>
            ))}
          </ul>
        </section>
      )}
          </>
        }
      />
    </div>
  );
}
