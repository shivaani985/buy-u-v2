import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import test from "node:test";
import ts from "typescript";
import * as jsxRuntime from "react/jsx-runtime";
import { resolveLegacyAdminRedirect } from "../src/lib/admin/legacy-links.ts";
import {
  buildPrivateDisputeEvidenceUrl,
  COMPLETED_ORDER_DISPUTE_WINDOW_HOURS,
  DISPUTE_REASONS,
  evaluateBuyerDisputeEligibility,
  getDisputeResolutionSummary,
  getReportReasons,
  getDisputeReasonLabel,
  getDisputeRefundStatus,
  getResolutionExplanationLength,
  getDisputeStatusBadge,
  getSellerDisputeEarningsDisplay,
  isDisputeEvidencePathAuthorized,
  isDisputeEvidencePathOwned,
  isValidDisputeReasonCode,
  isValidResolutionExplanation,
  MAX_DISPUTE_EVIDENCE_BYTES,
  validateDisputeEvidenceFileMeta,
} from "../src/lib/disputes/validation.ts";
import { computeSellerFinancials } from "../src/lib/seller/financials.ts";
import { getProtectionExpiresAt, isEligibleForWithdrawalRelease } from "../src/lib/financials/policy.ts";

const REPO_ROOT = path.resolve(import.meta.dirname, "..");
const BUYER_ID = "1082a03e-c04c-4ae2-a162-c68d3a09b89c";
const SELLER_ID = "d3b398d8-9103-4bc2-84d3-6e0101b7659a";
const OTHER_ID = "17d414ce-8349-4dc2-bccd-94d9bd0ebc52";
const ORDER_ID = "3faaeecf-cd0d-45ef-b4b5-ea0910203103";

test("F08E: explanation limits use trimmed characters and service labels keep existing reason codes", () => {
  for (const value of ["", "\t\n ", "\u00a0".repeat(20), "x".repeat(19), "x".repeat(2001)]) {
    assert.equal(isValidResolutionExplanation(value), false);
  }
  assert.equal(isValidResolutionExplanation(` \t${"文字".repeat(10)}\n`), true);
  assert.equal(isValidResolutionExplanation("x".repeat(2000)), true);
  assert.equal(getResolutionExplanationLength(` ${"🙂".repeat(20)} `), 20);
  assert.equal(getDisputeReasonLabel("not_as_described", true), "Service not as agreed");
  assert.equal(getDisputeReasonLabel("not_as_described", false), "Item not as described");
});

test("Refund approval, failure, reconciliation and completion remain distinct", () => {
  const refund = { status: "pending_execution" };
  assert.equal(getDisputeRefundStatus("pending_execution", refund), "Refund Approved — Pending Execution");
  assert.equal(getDisputeRefundStatus("pending_execution", { ...refund, status: "reconciliation_required" }), "Refund Under Reconciliation");
  assert.equal(getDisputeRefundStatus("failed", { status: "failed" }), "Refund Execution Failed");
  assert.equal(getDisputeRefundStatus("pending_execution", null), "Refund Status Unavailable");
  assert.equal(getDisputeRefundStatus("executed", { ...refund, status: "succeeded" }), "completed");
});

test("FOD07-H verifier embeds the migration and confirms old return RPCs are removed", () => {
  const read = (suffix) => fs.readFileSync(path.join(REPO_ROOT, `docs/sql/phase-fod07h-remove-physical-returns${suffix}.sql`), "utf8").replaceAll("\r\n", "\n");
  assert.equal(read("").match(/^BEGIN;\n([\s\S]*?)^COMMIT;$/m)[1],
    read(".verify").match(/^-- BEGIN EMBEDDED MIGRATION BODY\n([\s\S]*?)^-- END EMBEDDED MIGRATION BODY$/m)[1]);
  assert.match(read(".verify"), /SET CONSTRAINTS ALL IMMEDIATE;\s+ROLLBACK;\s*$/);
  assert.match(read(""), /DROP FUNCTION public\.buyer_report_return_atomic\(uuid\)/);
});

test("F08E: verifier embeds the migration and only the admin projection includes internal notes", () => {
  const read = (name) => fs.readFileSync(path.join(REPO_ROOT, name), "utf8").replaceAll("\r\n", "\n");
  const sql = read("docs/sql/phase-f08e-resolution-explanation.sql");
  const verifier = read("docs/sql/phase-f08e-resolution-explanation.verify.sql");
  assert.equal(sql.match(/^BEGIN;\n([\s\S]*?)^COMMIT;$/m)[1],
    verifier.match(/^-- BEGIN EMBEDDED MIGRATION BODY\n([\s\S]*?)^-- END EMBEDDED MIGRATION BODY$/m)[1]);
  const loader = read("src/lib/disputes/data.ts");
  const projection = loader.match(/const SAFE_DISPUTE_SELECT =\s*"([^"\n]+)"/)[1];
  assert.match(projection, /resolution_explanation/);
  assert.doesNotMatch(projection, /admin_notes/);
  assert.match(read("src/components/admin/AdminDisputesClient.tsx"), /disabled=\{busyId !== null \|\| !canResolve\}/);
});

test("1. Dispute reasons, protection eligibility, and invalid status rejection", () => {
  for (const r of DISPUTE_REASONS) {
    assert.equal(isValidDisputeReasonCode(r.code), true);
    assert.ok(
      r.label.length >= 10,
      `Reason "${r.code}" label "${r.label}" must be >= 10 chars for order_disputes_reason_check`
    );
  }
  assert.equal(DISPUTE_REASONS.find((r) => r.code === "other")?.label, "Other (please specify)");
  assert.equal(isValidDisputeReasonCode("invalid_reason"), false);

  const nowMs = Date.parse("2026-11-24T12:00:00Z");

  // Paid & handed_over with verified payment are eligible
  assert.equal(
    evaluateBuyerDisputeEligibility({
      status: "paid",
      paidAt: "2026-11-24T06:00:00Z",
      completedAt: null,
      hasActiveDispute: false,
      nowMs,
    }).eligible,
    true
  );
  assert.equal(
    evaluateBuyerDisputeEligibility({
      status: "handed_over",
      paidAt: "2026-11-24T06:00:00Z",
      completedAt: null,
      hasActiveDispute: false,
      nowMs,
    }).eligible,
    true
  );

  // Completed within 72-hour (3-day) protection window -> eligible; at/after 72 hours -> rejected
  assert.equal(COMPLETED_ORDER_DISPUTE_WINDOW_HOURS, 72);
  assert.equal(
    evaluateBuyerDisputeEligibility({
      status: "completed",
      paidAt: "2026-11-22T06:00:00Z",
      completedAt: "2026-11-22T08:00:00Z",
      hasActiveDispute: false,
      nowMs,
    }).eligible,
    true
  );
  assert.equal(
    evaluateBuyerDisputeEligibility({
      status: "completed",
      paidAt: "2026-11-20T06:00:00Z",
      completedAt: "2026-11-20T08:00:00Z",
      hasActiveDispute: false,
      nowMs,
    }).eligible,
    false
  );

  // Unpaid, expired, cancelled, refunded, active dispute, pending refund execution -> all blocked
  for (const badStatus of ["pending_payment", "expired", "cancelled", "refunded", "disputed"]) {
    assert.equal(
      evaluateBuyerDisputeEligibility({
        status: badStatus,
        paidAt: badStatus === "pending_payment" ? null : "2026-11-24T06:00:00Z",
        completedAt: null,
        hasActiveDispute: false,
        nowMs,
      }).eligible,
      false
    );
  }
  assert.equal(
    evaluateBuyerDisputeEligibility({
      status: "paid",
      paidAt: "2026-11-24T06:00:00Z",
      completedAt: null,
      hasActiveDispute: true,
      nowMs,
    }).eligible,
    false
  );
  assert.equal(
    evaluateBuyerDisputeEligibility({
      status: "paid",
      paidAt: "2026-11-24T06:00:00Z",
      completedAt: null,
      hasActiveDispute: false,
      hasPendingRefundExecution: true,
      nowMs,
    }).eligible,
    false
  );
});

test("FOD07 filters dispute reasons by role, service and purchased collection window", () => {
  const start = Date.parse("2026-11-27T03:00:00Z");
  const end = Date.parse("2026-11-27T04:00:00Z");
  const order = { status: "paid", isServiceOrder: false, items: [{
    isFood: true, availabilityMode: "pre_order",
    pickupWindowStart: new Date(start).toISOString(), pickupWindowEnd: new Date(end).toISOString(),
  }] };
  const codes = (role, order, time) => getReportReasons(role, order, time).map(({ code }) => code);
  assert.ok(codes("buyer", order, end).includes("food_quality"));
  assert.ok(!codes("buyer", order, end).includes("buyer_no_show"));
  assert.ok(!codes("seller", order, start - 1).includes("buyer_pin_refusal"));
  assert.ok(codes("seller", order, start).includes("buyer_pin_refusal"));
  assert.ok(!codes("seller", order, end - 1).includes("buyer_no_show"));
  assert.ok(codes("seller", order, end).includes("buyer_no_show"));
  assert.ok(!codes("seller", { ...order, status: "completed" }, end).includes("buyer_no_show"));
  const service = { ...order, isServiceOrder: true, items: [] };
  assert.ok(codes("seller", service, start).includes("buyer_service_refusal"));
  assert.ok(!codes("seller", service, start).includes("buyer_no_show"));
  assert.equal(getReportReasons("buyer", service, start).find(({ code }) => code === "not_received")?.label,
    "Service not delivered or incomplete");
});

test("FOD07 final settlement ends the hold and blocks another financial dispute", () => {
  const completedAt = "2026-11-27T00:00:00.000Z";
  const deadline = "2026-12-04T00:00:00.000Z";
  const settledAt = "2026-11-28T00:00:00.000Z";
  const now = Date.parse(settledAt);
  assert.equal(getProtectionExpiresAt(completedAt, deadline), deadline);
  assert.equal(getProtectionExpiresAt(completedAt, deadline, settledAt), settledAt);
  assert.equal(isEligibleForWithdrawalRelease(completedAt, now, deadline), false);
  assert.equal(isEligibleForWithdrawalRelease(completedAt, now, deadline, settledAt), true);
  const order = { status: "completed", paidAt: completedAt, completedAt, protectionExpiresAt: deadline,
    hasActiveDispute: false, nowMs: now };
  assert.equal(evaluateBuyerDisputeEligibility(order).eligible, true);
  assert.equal(evaluateBuyerDisputeEligibility({ ...order, disputeSettledAt: settledAt }).eligible, false);
});

test("FOD07 verifier embeds the migration exactly and rolls back under LF and CRLF", () => {
  const read = (suffix) => fs.readFileSync(path.join(REPO_ROOT, `docs/sql/phase-fod07-seller-disputes${suffix}.sql`), "utf8");
  for (const ending of ["\n", "\r\n"]) {
    const normalize = (sql) => sql.replace(/\r?\n/g, ending);
    const migration = normalize(read(""));
    const verifier = normalize(read(".verify"));
    assert.equal(
      migration.split(`BEGIN;${ending}`)[1].split("COMMIT;")[0],
      verifier.split(`-- BEGIN EMBEDDED MIGRATION BODY${ending}`)[1].split("-- END EMBEDDED MIGRATION BODY")[0],
    );
    assert.ok(verifier.trimEnd().endsWith("ROLLBACK;"));
  }
});

test("2. Private evidence file validation, path ownership & non-public URL contract", () => {
  assert.equal(validateDisputeEvidenceFileMeta({ type: "image/jpeg", size: 1024 }).ok, true);
  assert.equal(validateDisputeEvidenceFileMeta({ type: "image/png", size: 1024 }).ok, true);
  assert.equal(validateDisputeEvidenceFileMeta({ type: "image/webp", size: 1024 }).ok, true);
  assert.equal(validateDisputeEvidenceFileMeta({ type: "application/pdf", size: 1024 }).ok, false);
  assert.equal(
    validateDisputeEvidenceFileMeta({ type: "image/jpeg", size: MAX_DISPUTE_EVIDENCE_BYTES + 1 }).ok,
    false
  );

  const validBuyerPath = `${BUYER_ID}/${ORDER_ID}/1700-abc123.jpg`;
  const validSellerPath = `${SELLER_ID}/${ORDER_ID}/1700-def456.png`;
  const spoofedPath = `${OTHER_ID}/${ORDER_ID}/1700-bad.jpg`;
  const traversalPath = `${BUYER_ID}/${ORDER_ID}/../secret.jpg`;

  assert.equal(isDisputeEvidencePathOwned(validBuyerPath, BUYER_ID, ORDER_ID), true);
  assert.equal(isDisputeEvidencePathOwned(validSellerPath, BUYER_ID, ORDER_ID), false);
  assert.equal(isDisputeEvidencePathOwned(traversalPath, BUYER_ID, ORDER_ID), false);

  assert.equal(isDisputeEvidencePathAuthorized(validBuyerPath, ORDER_ID, [BUYER_ID, SELLER_ID]), true);
  assert.equal(isDisputeEvidencePathAuthorized(validSellerPath, ORDER_ID, [BUYER_ID, SELLER_ID]), true);
  assert.equal(isDisputeEvidencePathAuthorized(spoofedPath, ORDER_ID, [BUYER_ID, SELLER_ID]), false);

  const url = buildPrivateDisputeEvidenceUrl(ORDER_ID, validBuyerPath);
  assert.match(url, /^\/api\/disputes\/evidence\?/);
  assert.doesNotMatch(url, /storage\/v1\/object\/public/);
});

test("3. Financial integrity: frozen dispute balance isolated, pending_execution refund stays frozen, unaffected sibling order stays intact", () => {
  const now = new Date("2026-11-24T12:00:00Z");

  const fin = computeSellerFinancials({
    orders: [
      // Sibling A: disputed with full_refund proposal pending_execution (MUST stay frozen!)
      {
        id: "child-a",
        order_code: "BU-2611-A1",
        subtotal_sen: 1500,
        commission_sen: 30,
        seller_net_sen: 1470,
        total_paid_sen: 1500,
        status: "disputed",
        paid_at: "2026-11-24T06:00:00Z",
        completed_at: null,
        created_at: "2026-11-24T05:55:00Z",
      },
      // Sibling B: completed > 72h ago and unaffected -> Available for Payout
      {
        id: "child-b",
        order_code: "BU-2611-B1",
        subtotal_sen: 2000,
        commission_sen: 40,
        seller_net_sen: 1960,
        total_paid_sen: 2000,
        status: "completed",
        paid_at: "2026-11-20T06:00:00Z",
        completed_at: "2026-11-20T08:00:00Z",
        created_at: "2026-11-20T05:55:00Z",
      },
    ],
    orderItems: [],
    payments: [],
    payoutRequests: [],
    disputes: [
      {
        order_id: "child-a",
        status: "resolved",
        refund_amount_sen: 1500,
        refund_execution_status: "pending_execution",
      },
    ],
    range: "30d",
    now,
  });

  // Refund is NOT executed yet -> frozenDisputeSen = 1470, NOT deducted as executed refund, NOT in Available for Payout
  assert.equal(fin.frozenDisputeSen, 1470);
  assert.equal(fin.pendingSettlementSen, 0);
  assert.equal(fin.availableForPayoutSen, 1960);

  // Resolution summary clearly marks pending execution
  const sum = getDisputeResolutionSummary({
    resolutionType: "full_refund",
    refundAmountSen: 1500,
    refundExecutionStatus: "pending_execution",
  });
  assert.equal(sum, "Full refund pending execution (RM 15.00)");
  assert.equal(getDisputeResolutionSummary({
    resolutionType: "partial_refund", refundAmountSen: 500, refundExecutionStatus: "executed",
  }), "Partial refund completed (RM 5.00)");
  assert.equal(getDisputeStatusBadge("under_review").label, "Under Review");
});

test("F08D: admin applies the returned resolution before refreshing and gates the form on resolved status", () => {
  const action = fs.readFileSync(path.join(REPO_ROOT, "src/app/disputes/actions.ts"), "utf8");
  const panel = fs.readFileSync(path.join(REPO_ROOT, "src/components/admin/AdminDisputesClient.tsx"), "utf8");
  assert.match(action, /const \{ data, error \} = await supabase\.rpc\("admin_resolve_order_dispute_atomic"/);
  assert.match(action, /row\.status !== "resolved"[\s\S]*?resolution: \{\s*status: "resolved"/);
  assert.match(panel, /d\.status === "resolved" \? d : \{ \.\.\.d,[^\n]*\.\.\.savedResolutions\[d\.id\]/);
  assert.match(panel, /if \(resolution\) setSavedResolutions[\s\S]*?router\.refresh\(\)/);
  assert.match(panel, /const isResolved = d\.status === "resolved"/);
  assert.match(panel, /const isUnderReview = d\.status === "under_review"/);
  assert.match(panel, /\{isUnderReview \? \([\s\S]*?Record Resolution/);
});

test("4. Phase 6D.1 SQL migration security, atomicity, lock order, and privacy invariants", () => {
  const sql = fs.readFileSync(
    path.join(REPO_ROOT, "docs/sql/phase-6d1-disputes-buyer-protection.sql"),
    "utf8"
  );

  assert.match(sql, /STATUS:\s*PROPOSAL ONLY/i);
  // Drop legacy single-dispute-ever UNIQUE(order_id); retain partial unique index for active disputes
  assert.match(sql, /DROP CONSTRAINT IF EXISTS order_disputes_order_id_key/);
  assert.match(sql, /idx_order_disputes_one_active_per_order/);
  // All 6 stored reason labels >= 10 chars ("Other order issue")
  assert.match(sql, /WHEN 'other'\s+THEN 'Other order issue'/);
  // Temporarily revoke direct client writes on payout_requests until Phase 6D.4
  assert.match(sql, /REVOKE INSERT, UPDATE, DELETE ON public\.payout_requests FROM PUBLIC, anon, authenticated/);
  // Hosted payout statuses aligned (pending, paid)
  assert.match(sql, /IN \('pending', 'paid'\)/);
  // Evidence objects verified to exist in storage.objects for private dispute-evidence bucket
  assert.match(sql, /FROM storage\.objects so/);
  assert.match(sql, /EVIDENCE_OBJECT_NOT_FOUND/);
  // Admin resolution requires genuinely disputed order & guards against repeated refunds
  assert.match(sql, /IF v_order\.status <> 'disputed' THEN\s+RAISE EXCEPTION 'ORDER_NOT_DISPUTED'/);
  assert.match(sql, /ORDER_ALREADY_REFUNDED/);
  // Admin-only columns revoked from authenticated/anon
  assert.match(sql, /REVOKE ALL ON public\.order_disputes FROM PUBLIC, anon, authenticated/);
  assert.doesNotMatch(sql, /GRANT SELECT \([^)]*admin_notes/i);
  // Private evidence bucket enforced
  assert.match(sql, /UPDATE storage\.buckets\s+SET public = false\s+WHERE id = 'dispute-evidence'/);
  // All 4 new SECURITY DEFINER RPCs installed
  assert.match(sql, /CREATE OR REPLACE FUNCTION public\.open_order_dispute_atomic\(/);
  assert.match(sql, /CREATE OR REPLACE FUNCTION public\.submit_seller_dispute_response_atomic\(/);
  assert.match(sql, /CREATE OR REPLACE FUNCTION public\.admin_mark_dispute_under_review_atomic\(/);
  assert.match(sql, /CREATE OR REPLACE FUNCTION public\.admin_resolve_order_dispute_atomic\(/);
  // Completed-order 7-day protection window + already-disbursed funds guard
  assert.match(sql, /interval '7 days'/);
  assert.match(sql, /FUNDS_ALREADY_DISBURSED/);
  // Admin authorization enforced via is_active_admin()
  assert.match(sql, /NOT public\.is_active_admin\(\)/);
  // Refund proposals stay pending_execution and keep order frozen (`disputed`)
  assert.match(sql, /v_exec_status := 'pending_execution'/);
  assert.match(sql, /v_next_order_status := 'disputed'/);
  // Release to seller restores previous_order_status without skipping receipt confirmation
  assert.match(sql, /v_next_order_status := v_dispute\.previous_order_status/);
  // Phase 6C RPCs also block pending_execution refunds
  assert.match(sql, /d\.refund_execution_status = 'pending_execution'/);
});

test("5. Zero admin_notes exposure in buyer/seller dispute queries & zero public evidence URLs", () => {
  const disputesData = fs.readFileSync(
    path.join(REPO_ROOT, "src/lib/disputes/data.ts"),
    "utf8"
  );
  // SAFE_DISPUTE_SELECT must NEVER include admin_notes
  const safeSelectMatch = disputesData.match(/const SAFE_DISPUTE_SELECT =\s*"([^"]+)"/);
  assert.ok(safeSelectMatch, "SAFE_DISPUTE_SELECT constant must exist");
  assert.doesNotMatch(safeSelectMatch[1], /admin_notes|resolved_by|under_review_by/);
});

test("6. F08E-R: Admin dispute-opened notification trigger parity, filtering, dedupe, and /admin deep-link", async () => {
  const read = (name) => fs.readFileSync(path.join(REPO_ROOT, name), "utf8").replaceAll("\r\n", "\n");
  const sql = read("docs/sql/phase-f08e-r-dispute-notifications.sql");
  const verifier = read("docs/sql/phase-f08e-r-dispute-notifications.verify.sql");

  assert.equal(
    sql.match(/^BEGIN;\n([\s\S]*?)^COMMIT;$/m)[1],
    verifier.match(/^-- BEGIN EMBEDDED MIGRATION BODY\n([\s\S]*?)^-- END EMBEDDED MIGRATION BODY$/m)[1]
  );
  assert.match(sql, /AFTER INSERT ON public\.order_disputes/);
  assert.match(sql, /'New Dispute Requires Review'/);
  assert.match(sql, /'Dispute ' \|\| NEW\.dispute_code \|\| ' opened for order #' \|\| v_order_code \|\| '\.'/);
  assert.match(sql, /'\/admin\?dispute=' \|\| NEW\.dispute_code \|\| '#dispute-' \|\| NEW\.id::text/);
  assert.match(sql, /'admin-dispute-opened-' \|\| NEW\.id::text/);
  assert.match(sql, /WHERE au\.active = true/);
  assert.match(sql, /lower\(COALESCE\(p\.status, ''\)\) = 'active'/);
  assert.match(sql, /u\.email_confirmed_at IS NOT NULL/);
  assert.match(sql, /ON CONFLICT \(user_id, dedupe_key\) WHERE dedupe_key IS NOT NULL DO NOTHING/);
  assert.match(verifier, /EXCEPTION WHEN insufficient_privilege THEN\s+IF SQLERRM <> 'FORBIDDEN_BUYER_ONLY' THEN RAISE; END IF;/);
  assert.doesNotMatch(verifier, /EXCEPTION WHEN OTHERS/);
  assert.match(verifier, /SET CONSTRAINTS ALL IMMEDIATE;[\s\S]*ROLLBACK;\s*$/);

  const adminPage = read("src/app/admin/page.tsx");
  const adminDisputesPage = read("src/app/admin/disputes/page.tsx");
  const adminClient = read("src/components/admin/AdminDisputesClient.tsx");
  const disputeActions = read("src/app/disputes/actions.ts");
  const siteHeader = read("src/components/layout/SiteHeader.tsx");
  const caseCode = "CASE-DEMO 1";
  const destination = new URL(resolveLegacyAdminRedirect({ dispute: "  " + caseCode + "  " }), "https://example.test");
  assert.equal(destination.pathname, "/admin/disputes");
  assert.equal(destination.searchParams.get("dispute"), caseCode);
  assert.match(adminPage, /resolveLegacyAdminRedirect\(sp\)[\s\S]*?redirect\(legacyTarget\)/);
  assert.match(adminDisputesPage, /await requireActiveAdminSession\(\)[\s\S]*?if \(!auth\.authorized\) return <AdminAccessDenied \/>[\s\S]*?await getAdminDisputesData\(auth\.session\)/);
  assert.match(adminDisputesPage, /initialDispute=\{sp\.dispute\?\.trim\(\) \|\| undefined\}/);
  const { outputText } = ts.transpileModule(adminDisputesPage, {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, jsx: ts.JsxEmit.ReactJSX },
  });
  const exports = {};
  let authorized = false;
  let reads = 0;
  const session = { profile: { id: "admin-fixture" } };
  const disputes = [{ disputeCode: "OTHER CASE" }, { disputeCode: caseCode }];
  const AdminAccessDenied = () => null;
  const AdminDisputesClient = () => null;
  const modules = {
    "react/jsx-runtime": jsxRuntime,
    "@/components/admin/ui/AdminAccessDenied": { AdminAccessDenied },
    "@/components/admin/AdminDisputesClient": { AdminDisputesClient },
    "@/components/admin/ui/AdminPrimitives": { AdminPageHeader: () => null, AdminUnavailableState: () => null },
    "@/lib/admin/route-data": { requireActiveAdminSession: async () => ({ authorized, session }) },
    "@/lib/disputes/data": { getAdminDisputesData: async (value) => {
      assert.equal(value, session);
      reads++;
      return { disputes };
    } },
  };
  new Function("exports", "require", outputText)(exports, (name) => {
    assert.ok(Object.hasOwn(modules, name), name);
    return modules[name];
  });
  const routeProps = { searchParams: Promise.resolve({ dispute: "  " + caseCode + "  " }) };
  assert.equal((await exports.default(routeProps)).type, AdminAccessDenied);
  assert.equal(reads, 0);
  authorized = true;
  const page = await exports.default(routeProps);
  assert.equal(reads, 1);
  const selected = page.props.children.find((child) => child.type === AdminDisputesClient);
  assert.equal(selected.props.initialDispute, caseCode);
  assert.equal(selected.props.disputes, disputes);
  assert.match(adminClient, /d\.disputeCode\.toLowerCase\(\) === targetLower/);
  assert.match(adminClient, /id=\{`dispute-\$\{d\.id\}`\}/);
  assert.match(adminClient, /d\.id\.toLowerCase\(\) === q \|\|/);
  assert.match(disputeActions, /revalidatePath\("\/admin"\)/);
  assert.match(disputeActions, /revalidatePath\("\/notifications"\)/);
  assert.match(siteHeader, /table: "notifications"/);
  assert.match(siteHeader, /window\.location\.pathname === "\/notifications"/);
  assert.match(siteHeader, /href="\/notifications"[\s\S]*effectiveNotifCount/);
});

test("7. F08E: Seller dispute earnings label reflects frozen, full refund, partial refund, and release states", () => {
  const nowMs = Date.parse("2026-11-27T04:00:00Z");
  const completedAt = "2026-11-25T04:00:00Z";
  const futureProtection = "2026-11-28T04:00:00Z";
  const pastProtection = "2026-11-27T04:00:00Z";

  // Active dispute & pending/blocking refund stay frozen
  assert.equal(
    getSellerDisputeEarningsDisplay({
      status: "open",
      orderStatus: "disputed",
      sellerNetSen: 1960,
      resolutionType: null,
      refundAmountSen: null,
      refundExecutionStatus: "not_applicable",
      refund: null,
    }, nowMs).label,
    "Earnings Frozen"
  );
  assert.equal(
    getSellerDisputeEarningsDisplay({
      status: "resolved",
      orderStatus: "disputed",
      sellerNetSen: 1960,
      resolutionType: "full_refund",
      refundAmountSen: 2000,
      refundExecutionStatus: "pending_execution",
      refund: { status: "awaiting_return", sellerDeductionSen: 1960 },
    }, nowMs).label,
    "Earnings Frozen"
  );

  // Successful full refund -> RM0.00 — Fully refunded
  const full = getSellerDisputeEarningsDisplay({
    status: "resolved",
    orderStatus: "refunded",
    sellerNetSen: 1960,
    resolutionType: "full_refund",
    refundAmountSen: 2000,
    refundExecutionStatus: "executed",
    refund: { status: "succeeded", sellerDeductionSen: 1960 },
  }, nowMs);
  assert.equal(full.amountSen, 0);
  assert.equal(full.label, "Fully Refunded");

  // Successful partial refund -> adjusted net + persisted protection deadline
  const partialProtected = getSellerDisputeEarningsDisplay({
    status: "resolved",
    orderStatus: "completed",
    sellerNetSen: 1960,
    resolutionType: "partial_refund",
    refundAmountSen: 500,
    refundExecutionStatus: "executed",
    refund: { status: "succeeded", sellerDeductionSen: 490 },
    completedAt,
    protectionExpiresAt: futureProtection,
  }, nowMs);
  assert.equal(partialProtected.amountSen, 1470);
  assert.equal(partialProtected.label, "In Buyer Protection");

  const partialAvailable = getSellerDisputeEarningsDisplay({
    status: "resolved",
    orderStatus: "completed",
    sellerNetSen: 1960,
    resolutionType: "partial_refund",
    refundAmountSen: 500,
    refundExecutionStatus: "executed",
    refund: { status: "succeeded", sellerDeductionSen: 490 },
    completedAt,
    protectionExpiresAt: pastProtection,
  }, nowMs);
  assert.equal(partialAvailable.label, "Earnings Hold Ended");

  // Release to seller -> restored full net + settlement status
  assert.equal(
    getSellerDisputeEarningsDisplay({
      status: "resolved",
      orderStatus: "paid",
      sellerNetSen: 1960,
      resolutionType: "release_to_seller",
      refundAmountSen: null,
      refundExecutionStatus: "not_applicable",
      refund: null,
    }, nowMs).label,
    "Pending Settlement"
  );
  assert.equal(
    getSellerDisputeEarningsDisplay({
      status: "resolved",
      orderStatus: "completed",
      sellerNetSen: 1960,
      resolutionType: "release_to_seller",
      refundAmountSen: null,
      refundExecutionStatus: "not_applicable",
      refund: null,
      completedAt,
      protectionExpiresAt: pastProtection,
    }, nowMs).label,
    "Earnings Hold Ended"
  );

  const client = fs.readFileSync(
    path.join(REPO_ROOT, "src/components/seller/SellerDisputesClient.tsx"),
    "utf8"
  );
  assert.match(client, /getSellerDisputeEarningsDisplay\(dispute, serverNow\)/);
  assert.doesNotMatch(client, /\(Frozen\)/);
});
