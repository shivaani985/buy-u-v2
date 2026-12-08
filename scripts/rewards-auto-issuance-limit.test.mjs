import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import {
  computeCampaignIssuanceLimit,
  couponSen,
  MAX_CAMPAIGN_ISSUANCE_LIMIT,
  validateNewCampaignIssuanceLimit,
} from "../src/lib/rewards.ts";

const read = (file) =>
  readFileSync(new URL(`../${file}`, import.meta.url), "utf8").replaceAll("\r\n", "\n");

test("RI01-RI03: Exact integer-sen floor division calculates issuance limit and rounds down", () => {
  assert.equal(computeCampaignIssuanceLimit(couponSen("100"), couponSen("1")), 100);
  assert.equal(computeCampaignIssuanceLimit(couponSen("100.00"), couponSen("2.00")), 50);
  assert.equal(computeCampaignIssuanceLimit(couponSen("100"), couponSen("3")), 33);
  assert.equal(computeCampaignIssuanceLimit(couponSen("200"), couponSen("5")), 40);
  assert.equal(computeCampaignIssuanceLimit(couponSen("200"), couponSen("200")), 1);
  assert.equal(computeCampaignIssuanceLimit(couponSen("10.50"), couponSen("3.50")), 3);
  assert.equal(computeCampaignIssuanceLimit(couponSen("10.49"), couponSen("3.50")), 2);
});

test("RI06: Invalid, empty, zero, negative, bad-precision, or under-budget inputs return null / validation error", () => {
  assert.equal(couponSen(""), null);
  assert.equal(couponSen("-10"), null);
  assert.equal(couponSen("10.999"), null);
  assert.equal(couponSen("abc"), null);
  assert.equal(computeCampaignIssuanceLimit(null, 100), null);
  assert.equal(computeCampaignIssuanceLimit(100, 0), null);
  assert.equal(computeCampaignIssuanceLimit(200, 300), null);
  assert.equal(
    computeCampaignIssuanceLimit((MAX_CAMPAIGN_ISSUANCE_LIMIT + 1) * 100, 100),
    null
  );

  const underBudget = validateNewCampaignIssuanceLimit({
    budgetSen: 200,
    discountSen: 300,
    submittedQuantity: 1,
  });
  assert.equal(underBudget.ok, false);
  assert.equal(underBudget.message, "The budget must cover at least one coupon.");
});

test("RI07: Server-side validation rejects inconsistent issuance limits and accepts matching calculated limit", () => {
  const mismatch = validateNewCampaignIssuanceLimit({
    budgetSen: 10000,
    discountSen: 300,
    submittedQuantity: 50,
  });
  assert.equal(mismatch.ok, false);
  assert.match(mismatch.message, /Total issuance limit must match/);

  const valid = validateNewCampaignIssuanceLimit({
    budgetSen: 10000,
    discountSen: 300,
    submittedQuantity: 33,
  });
  assert.deepEqual(valid, { ok: true, issuanceLimit: 33 });
});

test("RI04, RI05, RI08-RI11: Editor & server action preserve existing campaigns, original budget, presets, and simplified notice", () => {
  const editor = read("src/app/admin/rewards/CampaignEditor.tsx");
  assert.match(editor, /isNewCampaign = !campaign/);
  assert.match(editor, /readOnly=\{isNewCampaign\}/);
  assert.match(editor, /Automatically calculated/);
  assert.match(editor, /Estimated issuance capacity:/);
  assert.match(editor, /Based on RM/);
  assert.match(editor, /The budget must cover at least one coupon\./);
  assert.match(editor, /effectiveQuantityNum/);
  assert.doesNotMatch(editor, /Maximum allocated subsidy|Unallocated budget|Unused budget/);
  assert.match(editor, /Pilot presets/);

  const actions = read("src/app/admin/rewards/actions.ts");
  assert.match(actions, /if \(!id\) \{[\s\S]*?validateNewCampaignIssuanceLimit/);
  assert.match(actions, /p_budget_sen: budget/);
});
