import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";

const read = (file) =>
  readFileSync(new URL(`../${file}`, import.meta.url), "utf8").replaceAll("\r\n", "\n");

test("RUI03-01 & RUI03-02: Separated campaign cards with header, status, type, and non-ended Edit campaign button", () => {
  const page = read("src/app/admin/rewards/page.tsx");
  const search = read("src/app/admin/rewards/CampaignSearch.tsx");
  const card = read("src/app/admin/rewards/CampaignCard.tsx");
  assert.match(page, /<CampaignSearch/);
  assert.match(search, /<ul className="space-y-4">/);
  assert.match(search, /<CampaignCard/);
  assert.match(card, /rounded-2xl border border-\[#E5E5EA\] bg-white/);
  assert.match(card, /Free claim/);
  assert.match(card, /Points redemption ·/);
  assert.match(card, /campaign\.status !== "ended"/);
  assert.match(card, />[\s\n]*Edit campaign[\s\n]*<\/Link>/);
});

test("RUI03-03 & RUI03-04: Prominent discount offer, singular/plural per-account copy, and points requirement", () => {
  const card = read("src/app/admin/rewards/CampaignCard.tsx");
  assert.match(card, /text-2xl font-extrabold[\s\S]*formatSenToRm\(campaign\.discount_sen\)\s*\}\s*OFF/);
  assert.match(card, /campaign\.per_account_limit === 1 \? "coupon" : "coupons"/);
  assert.match(card, /per account/);
  assert.match(card, /campaign\.points_cost > 0 \? ` · \$\{pointsLabel\}` : ""/);
});

test("RUI03-05 & RUI03-06: Two performance tiles with safe progress bars, unissued/limit-reached copy, MYT schedule, and outstanding commitment", () => {
  const card = read("src/app/admin/rewards/CampaignCard.tsx");
  assert.match(card, /denominator <= 0[\s\S]*return 0;/);
  assert.match(card, /Coupons issued/);
  assert.match(card, /bg-\[#4E2A84\]/);
  assert.match(card, /unissued > 0 \? `\$\{unissued\.toLocaleString\("en-MY"\)\} unissued` : "Issuance limit reached"/);
  assert.match(card, /Remaining budget/);
  assert.match(card, /bg-\[#008386\]/);
  assert.match(card, /of \{formatBudget\(campaign\.budget_sen\)\} budget/);
  assert.match(card, /Starts: \{formatRewardDate\(campaign\.starts_at\)\}/);
  assert.match(card, /Ends: \{formatRewardDate\(campaign\.ends_at\)\}/);
  assert.match(card, /usage\.outstanding_sen > 0[\s\S]*Outstanding commitment: \{formatBudget\(usage\.outstanding_sen\)\}/);
});

test("RUI03-07, RUI03-08 & RUI03-09: Independent collapsed-by-default View/Hide details drawer with conditional Revoked", () => {
  const card = read("src/app/admin/rewards/CampaignCard.tsx");
  assert.match(card, /useState\(false\)/);
  assert.match(card, /expanded \? "Hide details" : "View details"/);
  assert.match(card, /aria-expanded=\{expanded\}/);
  assert.match(card, />Available<\/dt>/);
  assert.match(card, />Reserved<\/dt>/);
  assert.match(card, />Used<\/dt>/);
  assert.match(card, />Expired<\/dt>/);
  assert.match(card, /usage\.revoked > 0 &&[\s\S]*>Revoked<\/dt>/);
});

test("RUI03-10, RUI03-11, RUI03-12 & RUI03-13: Simplified financial terminology across Rewards without backend changes", () => {
  const page = read("src/app/admin/rewards/page.tsx");
  const card = read("src/app/admin/rewards/CampaignCard.tsx");

  assert.match(page, /label: "Actual coupon cost"/);
  assert.match(page, /<dt className="text-xs text-\[#6E6E73\]">Discount funded<\/dt>/);
  assert.match(page, /<dt className="text-xs text-\[#6E6E73\]">Recovered from refunds<\/dt>/);
  assert.match(page, /<dt className="text-xs text-\[#6E6E73\]">Actual coupon cost<\/dt>/);
  assert.doesNotMatch(page, /Gross subsidy used|Recovered subsidy|Net subsidy cost/);

  assert.match(card, /<dt className="text-xs text-\[#6E6E73\]">Discount funded<\/dt>/);
  assert.match(card, /<dt className="text-xs text-\[#6E6E73\]">Recovered from refunds<\/dt>/);
  assert.match(card, /<dt className="text-xs text-\[#6E6E73\]">Actual coupon cost<\/dt>/);
  assert.doesNotMatch(card, /gross subsidy|net cost|Net subsidy/i);
});
