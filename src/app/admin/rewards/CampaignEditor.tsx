"use client";

import { useMemo, useState } from "react";
import Link from "next/link";
import { AlertCircle, Coins, Gift, Info, Sparkles } from "lucide-react";
import { CouponVoucherCard } from "@/components/rewards/CouponVoucherCard";
import { RewardActionForm } from "@/components/rewards/RewardActionForm";
import styles from "@/components/rewards/rewards.module.css";
import { formatSenToRm } from "@/lib/format";
import {
  CAMPAIGN_STATUSES,
  computeCampaignIssuanceLimit,
  couponSen,
  LISTING_TYPES,
  toMytInput,
  type AdminCampaign,
  type CouponPreset,
  type ListingType,
} from "@/lib/rewards";
import { saveCampaign } from "./actions";

const rm = (sen: number | undefined) => (sen === undefined ? "" : (sen / 100).toFixed(2));
const formatBudget = (sen: number) => (sen === 0 ? "RM 0.00" : formatSenToRm(sen));

const ALL_LISTING_TYPES = Object.keys(LISTING_TYPES) as ListingType[];

export function CampaignEditor({
  campaign,
  usage,
  preset,
  presets,
}: {
  campaign?: AdminCampaign["campaign"];
  usage?: AdminCampaign;
  preset?: CouponPreset;
  presets: CouponPreset[];
}) {
  const initialPoints = campaign?.points_cost ?? preset?.points_cost ?? 0;
  const [name, setName] = useState(campaign?.name ?? preset?.name ?? "");
  const [status, setStatus] = useState(campaign?.status ?? "draft");
  const [description, setDescription] = useState(campaign?.description ?? "");
  const [campaignType, setCampaignType] = useState<"free" | "points">(initialPoints > 0 ? "points" : "free");
  const [discountStr, setDiscountStr] = useState(rm(campaign?.discount_sen ?? preset?.discount_sen));
  const [minimumStr, setMinimumStr] = useState(rm(campaign?.minimum_spend_sen ?? preset?.minimum_spend_sen));
  const [budgetStr, setBudgetStr] = useState(rm(campaign?.budget_sen));
  const [pointsStr, setPointsStr] = useState(initialPoints > 0 ? String(initialPoints) : "100");
  const [quantityStr, setQuantityStr] = useState(campaign ? String(campaign.issuance_limit) : "");
  const [perAccountStr, setPerAccountStr] = useState(campaign ? String(campaign.per_account_limit) : "1");
  const [validityStr, setValidityStr] = useState(campaign ? String(campaign.validity_days) : "7");
  const [startStr, setStartStr] = useState(campaign ? toMytInput(campaign.starts_at) : "");
  const [endStr, setEndStr] = useState(campaign ? toMytInput(campaign.ends_at) : "");
  const [listingTypes, setListingTypes] = useState<ListingType[]>(
    campaign ? [...campaign.eligible_listing_types] : [...ALL_LISTING_TYPES]
  );

  const toggleListingType = (kind: ListingType) => {
    setListingTypes((prev) =>
      prev.includes(kind) ? prev.filter((item) => item !== kind) : [...prev, kind]
    );
  };

  const isNewCampaign = !campaign;
  const discountSen = couponSen(discountStr.trim());
  const minimumSen = couponSen(minimumStr.trim());
  const budgetSen = couponSen(budgetStr.trim(), 99_999_999_999_999);
  const effectivePoints = campaignType === "free" ? 0 : Number.parseInt(pointsStr, 10);
  const quantityNum = Number.parseInt(quantityStr, 10);
  const perAccountNum = Number.parseInt(perAccountStr, 10);
  const validityNum = Number.parseInt(validityStr, 10);

  const autoIssuanceLimit = computeCampaignIssuanceLimit(budgetSen, discountSen);
  const effectiveQuantityStr = isNewCampaign
    ? autoIssuanceLimit !== null
      ? String(autoIssuanceLimit)
      : ""
    : quantityStr;
  const effectiveQuantityNum = isNewCampaign ? (autoIssuanceLimit ?? NaN) : quantityNum;

  const previewEndsIso = useMemo(() => {
    if (!endStr) return null;
    const parsed = new Date(`${endStr}:00+08:00`);
    return Number.isNaN(parsed.getTime()) ? null : parsed.toISOString();
  }, [endStr]);

  const validationWarnings = useMemo(() => {
    const issues: string[] = [];
    if (discountStr.trim() && (discountSen === null || discountSen <= 0)) {
      issues.push("Discount must be greater than RM 0.00.");
    }
    if (
      discountStr.trim() &&
      minimumStr.trim() &&
      discountSen !== null &&
      minimumSen !== null &&
      minimumSen < discountSen
    ) {
      issues.push("Minimum spend cannot be lower than the coupon discount.");
    }
    if (
      discountStr.trim() &&
      budgetStr.trim() &&
      discountSen !== null &&
      budgetSen !== null &&
      discountSen > 0 &&
      budgetSen < discountSen
    ) {
      issues.push("The budget must cover at least one coupon.");
    }
    if (campaignType === "points" && (!Number.isFinite(effectivePoints) || effectivePoints < 1)) {
      issues.push("Points redemption campaigns require a points cost of at least 1.");
    }
    if (
      Number.isFinite(effectiveQuantityNum) &&
      Number.isFinite(perAccountNum) &&
      effectiveQuantityNum > 0 &&
      perAccountNum > effectiveQuantityNum
    ) {
      issues.push("Per-account limit cannot exceed the total issuance limit.");
    }
    if (validityStr.trim() && (!Number.isFinite(validityNum) || validityNum < 1 || validityNum > 30)) {
      issues.push("Coupon validity must be between 1 and 30 days.");
    }
    if (startStr && endStr && startStr >= endStr) {
      issues.push("Campaign end date/time must be later than the start date/time.");
    }
    if (listingTypes.length === 0) {
      issues.push("Select at least one eligible listing type.");
    }
    return issues;
  }, [
    budgetSen,
    budgetStr,
    campaignType,
    discountSen,
    discountStr,
    effectivePoints,
    effectiveQuantityNum,
    endStr,
    listingTypes.length,
    minimumSen,
    minimumStr,
    perAccountNum,
    startStr,
    validityNum,
    validityStr,
  ]);

  return (
    <section
      id="campaign-editor"
      className={styles.surface + " scroll-mt-24 overflow-hidden"}
      aria-labelledby="campaign-form-heading"
    >
      <div className="flex flex-wrap items-center justify-between gap-3 border-b border-[#EFEFF4] px-4 py-4 sm:px-6">
        <div>
          <h2 id="campaign-form-heading" className="text-lg font-semibold tracking-[-0.015em] text-[#1D1D1F]">
            {campaign ? "Edit campaign" : "Create campaign"}
          </h2>
          <p className="mt-0.5 text-xs text-[#6E6E73]">
            Configure campaign terms, budget controls, and MYT schedule. Existing issued coupons always keep their original terms.
          </p>
        </div>
        <Link href="/admin/rewards#campaigns" className={styles.secondary}>
          Close editor
        </Link>
      </div>

      <div className="grid gap-6 p-4 sm:p-6 lg:grid-cols-[minmax(0,1.45fr)_minmax(0,0.95fr)]">
        {/* Left column: Grouped campaign form */}
        <div className="min-w-0">
          {!campaign && presets.length > 0 && (
            <div className="mb-5 flex flex-wrap items-center gap-2 rounded-xl border border-[#E5E5EA] bg-[#F5F5F7]/80 px-3.5 py-2.5">
              <span className="inline-flex items-center gap-1.5 text-xs font-semibold text-[#4A4656]">
                <Sparkles size={13} className="text-[#4E2A84]" aria-hidden="true" />
                Pilot presets
              </span>
              {presets.map((p) => {
                const isActive = p.discount_sen === preset?.discount_sen;
                return (
                  <Link
                    key={p.discount_sen}
                    href={"/admin/rewards?edit=new&preset=" + p.discount_sen + "#campaign-editor"}
                    className={`inline-flex min-h-8 items-center rounded-lg border px-2.5 text-xs font-semibold transition-colors ${
                      isActive
                        ? "border-[#4E2A84] bg-[#4E2A84] text-white"
                        : "border-[#DFDFE6] bg-white text-[#1D1D1F] hover:border-[#4E2A84]"
                    }`}
                    aria-current={isActive ? "true" : undefined}
                  >
                    {p.name}
                  </Link>
                );
              })}
            </div>
          )}

          <RewardActionForm
            action={saveCampaign}
            label={campaign ? "Save campaign" : "Create campaign"}
            successLabel={campaign ? undefined : "Campaign created"}
            confirmation={
              campaign
                ? "Save these campaign settings? Coupons already issued keep their original terms."
                : "Create this campaign with the selected status, limits and budget."
            }
          >
            <input type="hidden" name="id" value={campaign?.id ?? ""} />
            {campaignType === "free" && <input type="hidden" name="points" value="0" />}

            {/* A. Campaign details */}
            <fieldset className="space-y-3.5 rounded-xl border border-[#EFEFF4] bg-[#FAFAFC] p-4">
              <legend className="px-1 text-xs font-semibold uppercase tracking-wide text-[#4E2A84]">
                A. Campaign details
              </legend>

              <div className="grid gap-3.5 sm:grid-cols-3">
                <label className="text-sm font-medium text-[#1D1D1F] sm:col-span-2">
                  Campaign name
                  <input
                    name="name"
                    className={styles.control}
                    required
                    maxLength={120}
                    value={name}
                    onChange={(e) => setName(e.target.value)}
                    placeholder="e.g. RM3 OFF Campus Welcome"
                  />
                </label>
                <label className="text-sm font-medium text-[#1D1D1F]">
                  Status
                  <select
                    name="status"
                    className={styles.control}
                    value={status}
                    onChange={(e) => setStatus(e.target.value as AdminCampaign["campaign"]["status"])}
                  >
                    {CAMPAIGN_STATUSES.filter(
                      (item) => item !== "draft" || !campaign || campaign.status === "draft"
                    ).map((item) => (
                      <option key={item} value={item}>
                        {item.charAt(0).toUpperCase() + item.slice(1)}
                      </option>
                    ))}
                  </select>
                </label>
              </div>

              <label className="block text-sm font-medium text-[#1D1D1F]">
                Description <span className="font-normal text-[#6E6E73]">(optional)</span>
                <textarea
                  name="description"
                  className={styles.control}
                  rows={2}
                  maxLength={2000}
                  value={description}
                  onChange={(e) => setDescription(e.target.value)}
                  placeholder="Short member-facing note shown on the voucher card"
                />
              </label>

              <div>
                <span className="block text-sm font-medium text-[#1D1D1F]">Campaign type</span>
                <div className="mt-1.5 grid grid-cols-2 gap-2" role="group" aria-label="Campaign type">
                  <button
                    type="button"
                    onClick={() => setCampaignType("free")}
                    aria-pressed={campaignType === "free"}
                    className={`flex min-h-11 items-center justify-center gap-2 rounded-xl border px-3 text-sm font-semibold transition-colors ${
                      campaignType === "free"
                        ? "border-[#00A3A6] bg-[#E6F6F6] text-[#007375]"
                        : "border-[#E5E5EA] bg-white text-[#4A4656] hover:border-[#C5C5CE]"
                    }`}
                  >
                    <Gift size={15} aria-hidden="true" />
                    Free Coupon
                  </button>
                  <button
                    type="button"
                    onClick={() => setCampaignType("points")}
                    aria-pressed={campaignType === "points"}
                    className={`flex min-h-11 items-center justify-center gap-2 rounded-xl border px-3 text-sm font-semibold transition-colors ${
                      campaignType === "points"
                        ? "border-[#4E2A84] bg-[#F3EEF9] text-[#4E2A84]"
                        : "border-[#E5E5EA] bg-white text-[#4A4656] hover:border-[#C5C5CE]"
                    }`}
                  >
                    <Coins size={15} aria-hidden="true" />
                    Points Redemption
                  </button>
                </div>
              </div>
            </fieldset>

            {/* B. Coupon terms */}
            <fieldset className="space-y-3.5 rounded-xl border border-[#EFEFF4] bg-[#FAFAFC] p-4">
              <legend className="px-1 text-xs font-semibold uppercase tracking-wide text-[#4E2A84]">
                B. Coupon terms
              </legend>

              <div className="grid gap-3.5 sm:grid-cols-2">
                <label className="text-sm font-medium text-[#1D1D1F]">
                  Discount (RM)
                  <input
                    name="discount"
                    className={styles.control}
                    required
                    inputMode="decimal"
                    pattern={String.raw`[0-9]+(\.[0-9]{1,2})?`}
                    maxLength={15}
                    value={discountStr}
                    onChange={(e) => setDiscountStr(e.target.value)}
                    placeholder="3.00"
                  />
                </label>
                <label className="text-sm font-medium text-[#1D1D1F]">
                  Minimum spend (RM)
                  <input
                    name="minimum"
                    className={styles.control}
                    required
                    inputMode="decimal"
                    pattern={String.raw`[0-9]+(\.[0-9]{1,2})?`}
                    maxLength={15}
                    value={minimumStr}
                    onChange={(e) => setMinimumStr(e.target.value)}
                    placeholder="20.00"
                  />
                </label>
                {campaignType === "points" && (
                  <label className="text-sm font-medium text-[#1D1D1F] sm:col-span-2">
                    Points cost (BU Points)
                    <input
                      name="points"
                      className={styles.control}
                      required
                      type="number"
                      min={1}
                      max={2147483647}
                      value={pointsStr}
                      onChange={(e) => setPointsStr(e.target.value)}
                    />
                  </label>
                )}
              </div>

              <div className="border-t border-[#EFEFF4] pt-3">
                <span className="block text-sm font-medium text-[#1D1D1F]">Eligible listing types</span>
                <div className="mt-1.5 flex flex-wrap gap-x-5 gap-y-1">
                  {Object.entries(LISTING_TYPES).map(([value, label]) => {
                    const kind = value as ListingType;
                    return (
                      <label key={value} className="flex min-h-10 cursor-pointer items-center gap-2 text-sm text-[#1D1D1F]">
                        <input
                          type="checkbox"
                          name="listing_types"
                          value={value}
                          className={styles.check + " size-4"}
                          checked={listingTypes.includes(kind)}
                          onChange={() => toggleListingType(kind)}
                        />
                        {label}
                      </label>
                    );
                  })}
                </div>
              </div>
            </fieldset>

            {/* C. Budget and distribution */}
            <fieldset className="space-y-3.5 rounded-xl border border-[#EFEFF4] bg-[#FAFAFC] p-4">
              <legend className="px-1 text-xs font-semibold uppercase tracking-wide text-[#4E2A84]">
                C. Budget and distribution
              </legend>

              <div className="grid gap-3.5 sm:grid-cols-3">
                <label className="text-sm font-medium text-[#1D1D1F]">
                  Campaign budget (RM)
                  <input
                    name="budget"
                    className={styles.control}
                    required
                    inputMode="decimal"
                    pattern={String.raw`[0-9]+(\.[0-9]{1,2})?`}
                    maxLength={15}
                    value={budgetStr}
                    onChange={(e) => setBudgetStr(e.target.value)}
                    placeholder="150.00"
                  />
                </label>
                <label className="text-sm font-medium text-[#1D1D1F]">
                  Total issuance limit
                  <input
                    name="quantity"
                    className={
                      isNewCampaign
                        ? `${styles.control} cursor-default border-[#DDD5EC] bg-[#F5F2FB] font-semibold text-[#4E2A84]`
                        : styles.control
                    }
                    required
                    readOnly={isNewCampaign}
                    type="number"
                    min={1}
                    max={2147483647}
                    value={effectiveQuantityStr}
                    onChange={isNewCampaign ? undefined : (e) => setQuantityStr(e.target.value)}
                    placeholder={isNewCampaign ? "—" : "50"}
                  />
                  {isNewCampaign && (
                    <span className="mt-1 block text-[11px] font-normal text-[#6E6E73]">
                      Automatically calculated
                    </span>
                  )}
                </label>
                <label className="text-sm font-medium text-[#1D1D1F]">
                  Per-account limit
                  <input
                    name="per_account"
                    className={styles.control}
                    required
                    type="number"
                    min={1}
                    max={2147483647}
                    value={perAccountStr}
                    onChange={(e) => setPerAccountStr(e.target.value)}
                  />
                </label>
              </div>

              {usage ? (
                <div className="rounded-xl border border-[#E5E5EA] bg-white p-3 text-xs text-[#4A4656] tabular-nums">
                  <p className="font-semibold text-[#1D1D1F]">Current campaign usage</p>
                  <p className="mt-1">
                    Issued: <strong>{usage.issued.toLocaleString("en-MY")}</strong> /{" "}
                    {usage.campaign.issuance_limit.toLocaleString("en-MY")} · Outstanding:{" "}
                    <strong>{formatBudget(usage.outstanding_sen)}</strong> · Gross consumed:{" "}
                    <strong>{formatBudget(usage.gross_consumed_sen)}</strong> · Remaining budget:{" "}
                    <strong>{formatBudget(usage.uncommitted_sen)}</strong>
                  </p>
                </div>
              ) : (
                <div className="flex items-start gap-2 rounded-xl border border-[#E5E5EA] bg-white p-3 text-xs text-[#4A4656] tabular-nums">
                  <Info size={14} className="mt-0.5 shrink-0 text-[#1D70B8]" aria-hidden="true" />
                  <div>
                    {autoIssuanceLimit !== null && budgetSen !== null && discountSen !== null ? (
                      <>
                        <p className="font-semibold text-[#1D1D1F]">
                          Estimated issuance capacity:{" "}
                          {autoIssuanceLimit.toLocaleString("en-MY")}{" "}
                          {autoIssuanceLimit === 1 ? "coupon" : "coupons"}
                        </p>
                        <p className="mt-0.5 text-[#4A4656]">
                          Based on RM{(budgetSen / 100).toFixed(2)} budget and RM
                          {(discountSen / 100).toFixed(2)} discount per coupon.
                        </p>
                      </>
                    ) : budgetStr.trim() &&
                      discountStr.trim() &&
                      budgetSen !== null &&
                      discountSen !== null &&
                      discountSen > 0 &&
                      budgetSen < discountSen ? (
                      <p className="font-semibold text-[#9A5B00]">
                        The budget must cover at least one coupon.
                      </p>
                    ) : (
                      <p className="font-semibold text-[#1D1D1F]">
                        Estimated issuance capacity: Enter budget and discount
                      </p>
                    )}
                  </div>
                </div>
              )}
            </fieldset>

            {/* D. Schedule and validity */}
            <fieldset className="space-y-3.5 rounded-xl border border-[#EFEFF4] bg-[#FAFAFC] p-4">
              <legend className="px-1 text-xs font-semibold uppercase tracking-wide text-[#4E2A84]">
                D. Schedule and validity (MYT)
              </legend>

              <div className="grid gap-3.5 sm:grid-cols-3">
                <label className="text-sm font-medium text-[#1D1D1F]">
                  Starts (MYT)
                  <input
                    name="start"
                    className={styles.control}
                    required
                    type="datetime-local"
                    value={startStr}
                    onChange={(e) => setStartStr(e.target.value)}
                  />
                </label>
                <label className="text-sm font-medium text-[#1D1D1F]">
                  Ends (MYT)
                  <input
                    name="end"
                    className={styles.control}
                    required
                    type="datetime-local"
                    value={endStr}
                    onChange={(e) => setEndStr(e.target.value)}
                  />
                </label>
                <label className="text-sm font-medium text-[#1D1D1F]">
                  Validity (days)
                  <input
                    name="validity"
                    className={styles.control}
                    required
                    type="number"
                    min={1}
                    max={30}
                    value={validityStr}
                    onChange={(e) => setValidityStr(e.target.value)}
                  />
                </label>
              </div>
              <p className="text-xs text-[#6E6E73]">
                Voucher expiry is calculated from issuance (1–30 days) and is capped so it never exceeds the campaign end date/time.
              </p>
            </fieldset>

            {/* E. Audit and confirmation */}
            <fieldset className="space-y-3 rounded-xl border border-[#EFEFF4] bg-[#FAFAFC] p-4">
              <legend className="px-1 text-xs font-semibold uppercase tracking-wide text-[#4E2A84]">
                E. Audit and confirmation
              </legend>

              {validationWarnings.length > 0 && (
                <div
                  role="alert"
                  className="rounded-xl border border-[#F3D9A4] bg-[#FEF7E6] p-3 text-xs text-[#7A4700]"
                >
                  <p className="flex items-center gap-1.5 font-semibold">
                    <AlertCircle size={14} aria-hidden="true" />
                    Please check these settings before saving
                  </p>
                  <ul className="mt-1 list-disc space-y-0.5 pl-4">
                    {validationWarnings.map((issue) => (
                      <li key={issue}>{issue}</li>
                    ))}
                  </ul>
                </div>
              )}

              <label className="block text-sm font-medium text-[#1D1D1F]">
                Audit reason
                <textarea
                  name="reason"
                  className={styles.control}
                  rows={2}
                  required
                  maxLength={500}
                  placeholder="Record why this campaign is being created or updated"
                />
              </label>
            </fieldset>
          </RewardActionForm>
        </div>

        {/* Right column: Sticky Live Coupon Preview */}
        <aside className="space-y-4 lg:sticky lg:top-6 lg:self-start" aria-label="Live coupon preview">
          <div>
            <p className="text-xs font-semibold uppercase tracking-wide text-[#6E6E73]">
              Member voucher preview
            </p>
            <p className="mt-0.5 text-xs text-[#6E6E73]">
              Updates live using the same voucher card shown on My Rewards.
            </p>
          </div>

          <CouponVoucherCard
            name={name}
            description={description.trim() || null}
            discountSen={discountSen ?? 0}
            minimumSpendSen={minimumSen ?? 0}
            pointsCost={Number.isFinite(effectivePoints) && effectivePoints > 0 ? effectivePoints : 0}
            eligibleListingTypes={listingTypes}
            validityDays={Number.isFinite(validityNum) ? validityNum : 0}
            endsAt={previewEndsIso}
            preview
            footer={
              <span className="inline-flex min-h-10 w-full items-center justify-center rounded-xl bg-[#4E2A84] px-4 text-xs font-semibold text-white opacity-90">
                {campaignType === "free"
                  ? "Claim free coupon"
                  : `Redeem ${(Number.isFinite(effectivePoints) && effectivePoints > 0 ? effectivePoints : 0).toLocaleString("en-MY")} points`}
              </span>
            }
          />

          <div className="rounded-2xl border border-[#E5E5EA] bg-[#F5F5F7]/70 p-4 text-xs text-[#4A4656] tabular-nums">
            <p className="font-semibold text-[#1D1D1F]">Summary</p>
            <dl className="mt-2 space-y-1.5">
              <div className="flex justify-between gap-2">
                <dt className="text-[#6E6E73]">Status</dt>
                <dd className="font-semibold capitalize text-[#1D1D1F]">{status}</dd>
              </div>
              <div className="flex justify-between gap-2">
                <dt className="text-[#6E6E73]">Type</dt>
                <dd className="font-semibold text-[#1D1D1F]">
                  {campaignType === "free" ? "Free claim" : "Points redemption"}
                </dd>
              </div>
              <div className="flex justify-between gap-2">
                <dt className="text-[#6E6E73]">Budget cap</dt>
                <dd className="font-semibold text-[#1D1D1F]">
                  {budgetSen !== null && budgetSen >= 0 ? formatBudget(budgetSen) : "—"}
                </dd>
              </div>
              <div className="flex justify-between gap-2">
                <dt className="text-[#6E6E73]">Limits</dt>
                <dd className="font-semibold text-[#1D1D1F]">
                  {Number.isFinite(effectiveQuantityNum) && effectiveQuantityNum > 0
                    ? effectiveQuantityNum.toLocaleString("en-MY")
                    : "—"}{" "}
                  total ·{" "}
                  {Number.isFinite(perAccountNum) && perAccountNum > 0 ? perAccountNum : "—"} / member
                </dd>
              </div>
            </dl>
          </div>
        </aside>
      </div>
    </section>
  );
}
