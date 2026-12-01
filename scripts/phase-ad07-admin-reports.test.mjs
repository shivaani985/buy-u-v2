import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import ts from "typescript";

const read = (path) =>
  readFileSync(new URL(`../${path}`, import.meta.url), "utf8").replaceAll("\r\n", "\n");

function loadAction(rpcImpl) {
  const code = ts.transpileModule(read("src/app/marketplace-actions.ts"), {
    compilerOptions: { module: ts.ModuleKind.CommonJS },
  }).outputText;
  const exports = {};
  const revalidated = [];
  const mocks = {
    "next/cache": { revalidatePath: (p) => revalidated.push(p) },
    "@/lib/buyer/validation": {
      evaluateBuyerEligibility: () => ({ eligible: true }),
      isValidUuid: (v) => /^[\da-f]{8}-(?:[\da-f]{4}-){3}[\da-f]{12}$/i.test(v),
    },
    "@/lib/disputes/validation": {
      isValidUuid: (v) => /^[\da-f]{8}-(?:[\da-f]{4}-){3}[\da-f]{12}$/i.test(v),
    },
    "@/lib/marketplace/phase8": {
      REPORT_REASONS: ["Misleading listing"],
      parseRating: () => 5,
    },
    "@/lib/reviews/validation": {
      REVIEW_COMMENT_MAX: 1000,
      REVIEW_COMMENT_MIN: 10,
      normalizeReviewComment: (s) => s,
    },
    "@/lib/supabase/server": {
      getSessionSummary: async () => ({
        isAuthenticated: true,
        isActiveAdmin: true,
        profile: { id: "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa" },
      }),
      createSupabaseServerClient: async () => ({ rpc: rpcImpl }),
    },
    "@/lib/supabase/service": {
      getServerServiceClient: () => ({
        from: () => ({
          select: () => ({
            eq: () => ({ maybeSingle: async () => ({ data: null, error: null }) }),
          }),
        }),
      }),
    },
  };
  new Function("exports", "require", code)(exports, (name) => mocks[name]);
  return { exports, revalidated };
}

test("AD07 standalone SQL and rollback verifier have exact embedded body parity", () => {
  const sql = read("docs/sql/phase-ad07-admin-reports.sql");
  const verify = read("docs/sql/phase-ad07-admin-reports.verify.sql");
  const sqlBody = sql.match(/^BEGIN;\n([\s\S]*?)^COMMIT;\s*$/m)?.[1];
  const verifyBody = verify.match(
    /^-- BEGIN EMBEDDED MIGRATION BODY\n([\s\S]*?)^-- END EMBEDDED MIGRATION BODY$/m
  )?.[1];
  assert.ok(sqlBody, "Missing BEGIN/COMMIT body in migration");
  assert.ok(verifyBody, "Missing embedded migration body in verifier");
  assert.equal(sqlBody, verifyBody);
  assert.match(verify, /\nROLLBACK;\s*$/);
});

test("AD07 SQL revokes legacy report bypass, restores GUC on all paths, separates decision_reason from admin_notes, and uses strict notification helper", () => {
  const sql = read("docs/sql/phase-ad07-admin-reports.sql");
  const verify = read("docs/sql/phase-ad07-admin-reports.verify.sql");
  assert.match(sql, /ADD COLUMN IF NOT EXISTS decision_reason text/);
  assert.match(sql, /USE_AD07_ATOMIC_REPORT_ACTION/);
  assert.match(sql, /REVOKE ALL ON FUNCTION public\.admin_moderate_report_atomic\(uuid, text, text, text\)\s+FROM PUBLIC, anon, authenticated/);
  assert.match(sql, /ad07_insert_notification_strict/);
  assert.match(sql, /NEW\.decision_reason/);
  assert.doesNotMatch(sql, /NEW\.admin_notes/);
  assert.doesNotMatch(sql, /remains visible/);
  assert.match(sql, /v_prev_flag text := COALESCE\(current_setting\('app\.ad07_report_resolution', true\), ''\)/);
  assert.match(sql, /EXCEPTION WHEN OTHERS THEN\s+PERFORM set_config\('app\.ad07_report_resolution', v_prev_flag, true\);\s+RAISE;/);
  assert.match(sql, /TARGET_ALREADY_MODERATED/);
  assert.match(sql, /TARGET_NOT_FOUND/);
  assert.match(verify, /image_paths/);
  assert.match(verify, /au\.active = true/);
  assert.match(verify, /kind = 'product'/);
  assert.match(verify, /SYNTHETIC_FINALIZATION_FAILURE/);
  assert.doesNotMatch(verify, /interval '5 seconds'/);
});

test("adminResolveReportAction has no non-atomic fallback and maps atomic integrity errors cleanly", async () => {
  const calls = [];
  let nextError = { code: "PGRST202", message: "Could not find admin_resolve_report_action_atomic" };
  const { exports, revalidated } = loadAction(async (fn, args) => {
    calls.push([fn, args]);
    return { error: nextError };
  });

  assert.equal(exports.adminModerateReportAction, undefined);
  const reportId = "11111111-1111-4111-8111-111111111111";
  const targetId = "22222222-2222-4222-8222-222222222222";

  // Missing RPC must fail safely with exactly 1 RPC attempt and zero fallback mutations
  const missing = await exports.adminResolveReportAction({
    reportId,
    targetId,
    action: "take_down_listing",
    reason: "Counterfeit item verified",
  });
  assert.equal(missing.ok, false);
  assert.equal(calls.length, 1);
  assert.equal(calls[0][0], "admin_resolve_report_action_atomic");
  assert.deepEqual(revalidated, []);

  // Already-moderated error mapping
  nextError = { message: "TARGET_ALREADY_MODERATED" };
  const already = await exports.adminResolveReportAction({
    reportId,
    targetId,
    action: "take_down_listing",
    reason: "Counterfeit item verified",
  });
  assert.equal(already.ok, false);
  assert.match(already.message, /already hidden or suspended/i);

  // Success path revalidates affected routes
  nextError = null;
  const ok = await exports.adminResolveReportAction({
    reportId,
    targetId,
    action: "take_down_listing",
    reason: "Counterfeit item verified",
  });
  assert.equal(ok.ok, true);
  assert.ok(revalidated.includes("/admin"));
  assert.ok(revalidated.includes("/seller/listings"));
});
