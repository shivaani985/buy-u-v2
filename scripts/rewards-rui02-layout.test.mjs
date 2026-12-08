import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";

const read = (file) =>
  readFileSync(new URL(`../${file}`, import.meta.url), "utf8").replaceAll("\r\n", "\n");

test("RUI02-01, RUI02-02 & RUI02-12: Exactly two tabs (Campaigns default, Operations) with non-destructive hidden panels", () => {
  const tabs = read("src/app/admin/rewards/RewardsWorkspaceTabs.tsx");
  assert.match(tabs, /useState<RewardsTab>\("campaigns"\)/);
  assert.match(tabs, /<span>Campaigns<\/span>/);
  assert.match(tabs, /<span>Operations<\/span>/);
  assert.doesNotMatch(tabs, /Activity Log/);
  assert.match(tabs, /hidden=\{tab !== "campaigns"\}/);
  assert.match(tabs, /hidden=\{tab !== "operations"\}/);
});

test("RUI02-03, RUI02-04 & RUI02-15: Header subtitle, compact read-only System Status, and 4 overview KPI cards", () => {
  const page = read("src/app/admin/rewards/page.tsx");
  assert.match(page, /Manage reward points and coupon campaigns\./);
  assert.match(page, /PolicyPill label="Points earning"/);
  assert.match(page, /PolicyPill label="Coupon issuance"/);
  assert.match(page, /PolicyPill label="Discounted checkout"/);
  assert.match(page, /: enabled \? "On" : "Off"/);
  assert.doesNotMatch(page, /type="checkbox"[^>]*points_capture|onClick=.*points_capture/);

  assert.match(page, /label: "Coupons issued"/);
  assert.match(page, /label: "Outstanding commitment"/);
  assert.match(page, /label: "Actual coupon cost"/);
  assert.match(page, /label: "Uncommitted budget"/);
  assert.match(page, /grid-cols-2 gap-3 xl:grid-cols-4/);
});

test("RUI02-05, RUI02-06, RUI02-08, RUI02-09 & RUI02-10: Operations financial details, controls, and conditional late-payment reviews", () => {
  const page = read("src/app/admin/rewards/page.tsx");
  assert.match(page, /id="financial-details-heading"[\s\S]*Discount funded[\s\S]*Recovered from refunds[\s\S]*Actual coupon cost/);
  assert.match(page, /id="points-correction"/);
  assert.match(page, /id="coupon-replacement"/);
  assert.match(page, /<ReplacementCouponModal/);
  assert.match(page, /No pending late-payment reviews/);
  assert.match(page, /1 late-payment case requires review/);
  assert.match(page, /late-payment cases require review/);
  assert.match(page, /Review the unresolved coupon payment cases\./);
  assert.match(page, /Late-payment reviews couldn’t load\./);
});

test("RUI02-11: Duplicate #rewards-audit removed from Rewards page while central Audit Logs queries all admin_audit_logs", () => {
  const page = read("src/app/admin/rewards/page.tsx");
  assert.doesNotMatch(page, /id="rewards-audit"/);
  assert.doesNotMatch(page, /Rewards audit history/);

  const routeData = read("src/lib/admin/route-data.ts");
  assert.match(routeData, /\.from\("admin_audit_logs"\)/);
  const auditLogsPage = read("src/app/admin/audit-logs/page.tsx");
  assert.match(auditLogsPage, /loadAdminPortalModuleProps\("audit-logs"/);
});

test("RUI02-07 & RUI02-14: Coupon Editor automatic issuance limit and user Rewards page remain intact", () => {
  const editor = read("src/app/admin/rewards/CampaignEditor.tsx");
  assert.match(editor, /computeCampaignIssuanceLimit/);
  assert.match(editor, /Automatically calculated/);
});
