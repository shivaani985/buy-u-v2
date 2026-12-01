import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import {
  fetchAllStrict,
  paginateAdminItems,
  parseAdminListQuery,
} from "../src/lib/admin/pagination.ts";

const ROOT = process.cwd();
const read = (rel) => fs.readFileSync(path.join(ROOT, rel), "utf8");

test("1. Admin pagination helpers parse, slice deterministically, and surface errors separately from empty results", () => {
  const q1 = parseAdminListQuery({ usersPage: "2", usersQ: " demo ", usersStatus: "Suspended" }, "users", 2);
  assert.deepEqual(q1, { page: 2, pageSize: 2, q: "demo", status: "suspended" });

  const qBad = parseAdminListQuery({ usersPage: "-5" }, "users", 10);
  assert.equal(qBad.page, 1);

  const slice = paginateAdminItems(["a", "b", "c", "d", "e"], q1);
  assert.deepEqual(slice.items, ["c", "d"]);
  assert.equal(slice.totalCount, 5);
  assert.equal(slice.totalPages, 3);
  assert.equal(slice.error, undefined);

  const errSlice = paginateAdminItems(["a"], q1, "Database read failed.");
  assert.deepEqual(errSlice.items, []);
  assert.equal(errSlice.totalCount, 0);
  assert.equal(errSlice.error, "Database read failed.");
});

test("2. fetchAllStrict paginates multi-page datasets and fails closed on page error", async () => {
  const pages = [
    { data: [1, 2], error: null },
    { data: [3], error: null },
  ];
  let idx = 0;
  const ok = await fetchAllStrict(async () => pages[idx++], 2, 10);
  assert.equal(ok.error, null);
  assert.deepEqual(ok.data, [1, 2, 3]);

  const fail = await fetchAllStrict(async () => ({ data: null, error: { message: "boom" } }), 2, 10);
  assert.equal(fail.error, "boom");
  assert.deepEqual(fail.data, []);
});

test("3. Member moderation protects all admin accounts at server & SQL levels and consolidates Suspend Account", () => {
  const actions = read("src/app/marketplace-actions.ts");
  assert.match(actions, /from\("admin_users"\)/);
  assert.match(actions, /CANNOT_MODERATE_ADMIN_ACCOUNT/);
  assert.match(actions, /normalizedAction = input\.action === "restrict" \? "suspend" : input\.action/);

  const portal = read("src/components/admin/AdminPlatformPortalClient.tsx");
  assert.match(portal, /Protected administrator account/);
  assert.match(portal, /Suspend Account/);
  assert.match(portal, /Restore Account/);
  assert.match(portal, /AdminConfirmDialog/);

  const sql = read("docs/sql/phase-ab-admin-corrections.sql");
  assert.match(sql, /CANNOT_MODERATE_ADMIN_ACCOUNT/);
  assert.match(sql, /CANNOT_MODIFY_CLOSED_ACCOUNT/);
  assert.match(sql, /v_act := 'suspend'/);
});

test("4. Financial loaders and CSV export remove silent row limits and include legacy standalone payments", () => {
  const adminData = read("src/lib/financials/admin-data.ts");
  assert.doesNotMatch(adminData, /\.limit\((200|500)\)/);
  assert.match(adminData, /fetchAllStrict/);
  assert.match(adminData, /source: "legacy_order"/);
  assert.match(adminData, /if \(!ord \|\| ord\.checkout_session_id\) continue;/);

  const exportRoute = read("src/app/api/admin/financials/export/route.ts");
  assert.doesNotMatch(exportRoute, /\.limit\(500\)/);
  assert.match(exportRoute, /fetchAllStrict/);
  assert.match(exportRoute, /ToyyibPay Sandbox FPX \(Legacy\)/);

  const disputesData = read("src/lib/disputes/data.ts");
  assert.doesNotMatch(disputesData, /\.limit\(100\)/);
  assert.match(disputesData, /fetchAllStrict<RawDisputeRow>/);
});

test("5. Review context, eager admin thumbnails, report notifications, dispute dedupe & audit triggers are present", () => {
  const adminRouteData = read("src/lib/admin/route-data.ts");
  assert.match(adminRouteData, /moderation_reason/);
  assert.match(adminRouteData, /admin_notes/);
  assert.match(adminRouteData, /Target unavailable or deleted/);

  const portal = read("src/components/admin/AdminPlatformPortalClient.tsx");
  assert.match(portal, /<ReviewGallery media=\{rv\.media\} compact eager \/>/);

  const mediaRoute = read("src/app/api/reviews/media/route.ts");
  assert.match(mediaRoute, /!isAuthorizedMember && !session\.isActiveAdmin/);

  const sql = read("docs/sql/phase-ab-admin-corrections.sql");
  assert.match(sql, /trg_phase_ab_notify_admins_report_submitted/);
  assert.match(sql, /ab-report-submitted-/);
  assert.match(sql, /ib-dispute-response-seller-/);
  assert.match(sql, /ib-dispute-response-buyer-/);
  assert.match(sql, /trg_phase_ab_audit_dispute_transition/);
  assert.match(sql, /trg_phase_ab_audit_refund_transition/);
  assert.match(sql, /admin_log_financial_recovery_audit/);

  const rollback = read("docs/sql/phase-ab-admin-corrections.rollback.sql");
  assert.match(rollback, /DROP TRIGGER IF EXISTS trg_phase_ab_notify_admins_report_submitted/);
  assert.match(rollback, /DROP FUNCTION IF EXISTS public\.admin_log_financial_recovery_audit/);

  const verify = read("docs/sql/phase-ab-admin-corrections.verify.sql");
  assert.match(verify, /ROLLBACK;\s*$/);
  assert.match(verify, /VERIFY_FAIL_SELF_ADMIN_MOD_ALLOWED/);
  assert.match(verify, /VERIFY_FAIL_MEMBER_MOD_ALLOWED/);
  assert.match(verify, /VERIFY_FAIL_MOD_NOTIF_COLLISION/);
  assert.match(verify, /submit_report_atomic/);
  assert.match(verify, /VERIFY_FAIL_DISPUTE_RESPONSE_DEDUPE/);
  assert.match(verify, /VERIFY_FAIL_DISPUTE_AUDIT_COUNT/);
  assert.match(verify, /VERIFY_FAIL_REFUND_AUDIT_COUNT/);
  assert.match(verify, /VERIFY_FAIL_RECOVERY_ATTRIBUTION/);
  assert.match(verify, /has_function_privilege/);
});

test("6. Standalone SQL migration and embedded rollback verifier have exact byte-for-byte body parity", () => {
  const sql = read("docs/sql/phase-ab-admin-corrections.sql").replace(/\r\n/g, "\n");
  const verify = read("docs/sql/phase-ab-admin-corrections.verify.sql").replace(/\r\n/g, "\n");
  const standaloneBody = sql.match(/^BEGIN;\n([\s\S]*?)^COMMIT;\s*$/m)?.[1];
  const embeddedBody = verify.match(
    /^-- BEGIN EMBEDDED MIGRATION BODY\n([\s\S]*?)^-- END EMBEDDED MIGRATION BODY$/m
  )?.[1];
  assert.ok(standaloneBody && embeddedBody, "Both SQL bodies must exist");
  assert.equal(embeddedBody, standaloneBody);
  assert.match(sql, /'mod-user-' \|\| v_prof\.id::text \|\| '-' \|\| v_audit_id::text/);
  assert.doesNotMatch(sql, /extract\(epoch from v_now\)/);
});

test("7. Recovery server action distinguishes recovery admin from initiator and report deep-link targets exact case", () => {
  const finActions = read("src/app/financials/actions.ts");
  assert.match(finActions, /p_initiator_id: initiatorId/);
  assert.match(finActions, /outcomeStr === "held_uncertain"/);
  assert.match(finActions, /p_target_ref: targetRef/);

  const adminRouteData = read("src/lib/admin/route-data.ts");
  assert.match(adminRouteData, /highlightedReportId = sp\.report\?\.trim\(\)/);
  assert.match(adminRouteData, /highlightedReportId,/);

  const portal = read("src/components/admin/AdminPlatformPortalClient.tsx");
  assert.match(portal, /data-report-target=\{isTargeted \? "true" : undefined\}/);
});
