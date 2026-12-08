import { spawn, execFileSync } from "node:child_process";

const psql = process.argv[2];
if (!psql) {
  console.error("Usage: node scripts/rewards-r05-postgres-concurrency.mjs <psql-path>");
  process.exit(1);
}

function runSql(sql, role = null) {
  const full = role ? `SET ROLE ${role};\n${sql}` : sql;
  return execFileSync(psql, ["-X", "-w", "-v", "ON_ERROR_STOP=1", "-A", "-t", "-c", full], {
    encoding: "utf8",
    stdio: ["ignore", "pipe", "pipe"],
  }).trim();
}

function assertPermissionDenied(sql, role, label) {
  let errText = "";
  let succeeded = false;
  try {
    runSql(sql, role);
    succeeded = true;
  } catch (err) {
    errText = String(err.stderr || err.message || "");
  }
  if (succeeded) {
    throw new Error(`Role ${role} unexpectedly succeeded on ${label}`);
  }
  if (!/permission denied/i.test(errText)) {
    throw new Error(`Role ${role} failed on ${label} with non-permission error (expected 42501 permission denied): ${errText}`);
  }
}

function startSession(sql) {
  return new Promise((resolve) => {
    const child = spawn(psql, ["-X", "-w", "-v", "ON_ERROR_STOP=1", "-A", "-t", "-c", sql], {
      stdio: ["ignore", "pipe", "pipe"],
    });
    let out = "";
    let err = "";
    child.stdout.on("data", (d) => (out += d.toString()));
    child.stderr.on("data", (d) => (err += d.toString()));
    child.on("close", (code) => resolve({ code, out: out.trim(), err: err.trim() }));
  });
}

async function main() {
  // 1. Strict role-isolation checks: must fail with actual PostgreSQL 42501 permission denied
  for (const role of ["anon", "authenticated"]) {
    assertPermissionDenied(
      "SELECT * FROM buyu_rewards.reward_subsidy_recoveries LIMIT 1;",
      role,
      "buyu_rewards.reward_subsidy_recoveries"
    );
    assertPermissionDenied(
      "SELECT * FROM buyu_rewards.reward_late_payment_resolutions LIMIT 1;",
      role,
      "buyu_rewards.reward_late_payment_resolutions"
    );
    assertPermissionDenied(
      "SELECT public.release_reserved_coupon_after_nonpayment_atomic(gen_random_uuid(), 'no_bill_created_cancelled', NULL, NULL, '{}'::jsonb);",
      role,
      "release_reserved_coupon_after_nonpayment_atomic"
    );
    assertPermissionDenied(
      "SELECT public.record_late_payment_resolution_evidence_atomic(gen_random_uuid(), 'refunded_late_payment', 'TX', 100, 'SIM-LATE-RFD-1', clock_timestamp(), '{}'::jsonb);",
      role,
      "record_late_payment_resolution_evidence_atomic"
    );
  }

  // 2. Seed committed synthetic fixtures for two-session concurrency races
  const ids = runSql(`
    DO $$
    DECLARE
      v_admin uuid := '11111111-1111-4111-8111-111111111101';
      v_buyer uuid := '11111111-1111-4111-8111-111111111102';
      v_seller uuid := '11111111-1111-4111-8111-111111111103';
      v_seller2 uuid := '11111111-1111-4111-8111-111111111113';
      v_l1 uuid := '11111111-1111-4111-8111-111111111104';
      v_l2 uuid := '11111111-1111-4111-8111-111111111105';
      v_l3 uuid := '11111111-1111-4111-8111-111111111114';
      v_c1 uuid := '11111111-1111-4111-8111-111111111106';
      v_c2 uuid := '11111111-1111-4111-8111-111111111107';
      v_cat text;
      v_area text;
      v_camp uuid;
      v_v1 uuid;
      v_now timestamptz := clock_timestamp();
    BEGIN
      SELECT id INTO v_cat FROM public.categories LIMIT 1;
      SELECT id INTO v_area FROM public.collection_areas LIMIT 1;

      INSERT INTO auth.users (id, email, email_confirmed_at, raw_app_meta_data, raw_user_meta_data, aud, role) VALUES
        (v_admin, 'conc.admin@ums.edu.my', v_now - interval '5 days', '{"is_admin":true}'::jsonb, '{"full_name":"Conc Admin","faculty":"FKI"}'::jsonb, 'authenticated', 'authenticated'),
        (v_buyer, 'conc.buyer@iluv.ums.edu.my', v_now - interval '5 days', '{}'::jsonb, '{"full_name":"Conc Buyer","faculty":"FKI","matric_number":"CB050001"}'::jsonb, 'authenticated', 'authenticated'),
        (v_seller, 'conc.seller@iluv.ums.edu.my', v_now - interval '5 days', '{}'::jsonb, '{"full_name":"Conc Seller","faculty":"FKI","matric_number":"CS050001"}'::jsonb, 'authenticated', 'authenticated'),
        (v_seller2, 'conc.seller2@iluv.ums.edu.my', v_now - interval '5 days', '{}'::jsonb, '{"full_name":"Conc Seller 2","faculty":"FKI","matric_number":"CS050002"}'::jsonb, 'authenticated', 'authenticated');

      INSERT INTO public.admin_users (user_id, active) VALUES (v_admin, true) ON CONFLICT (user_id) DO UPDATE SET active = true;

      INSERT INTO public.listings (id, seller_id, title, description, kind, price_sen, quantity, reserved_quantity, status, category_id, collection_area_id, is_food, availability_mode) VALUES
        (v_l1, v_seller, 'Item A', 'Synthetic item A for R05 concurrency verification', 'pre_loved', 1000, 20, 0, 'published', v_cat, v_area, false, 'ready'),
        (v_l2, v_seller, 'Item B', 'Synthetic item B for R05 concurrency verification', 'pre_loved', 1000, 20, 0, 'published', v_cat, v_area, false, 'ready'),
        (v_l3, v_seller2, 'Item C', 'Synthetic item C for multi-seller subsidy recovery race', 'pre_loved', 1000, 20, 0, 'published', v_cat, v_area, false, 'ready');

      INSERT INTO public.cart_items (id, user_id, listing_id, quantity) VALUES
        (v_c1, v_buyer, v_l1, 1),
        (v_c2, v_buyer, v_l2, 1);

      CREATE OR REPLACE VIEW buyu_rewards.initial_points_activation AS
        SELECT (clock_timestamp() - interval '1 day') AS cutoff;
      CREATE OR REPLACE FUNCTION buyu_rewards.policy()
      RETURNS TABLE (rule_version integer, points_capture boolean, coupon_issuance boolean, discounted_checkout boolean, points_cutoff timestamptz)
      LANGUAGE sql STABLE SET search_path = pg_catalog AS $p$
        SELECT 1, true, true, true, (SELECT cutoff FROM buyu_rewards.initial_points_activation);
      $p$;

      PERFORM set_config('request.jwt.claims', json_build_object('sub', v_admin::text, 'role', 'authenticated')::text, true);
      PERFORM set_config('request.jwt.claim.sub', v_admin::text, true);
      v_camp := public.save_reward_coupon_campaign(
        NULL, 'Conc RM3', 'Concurrency test', 300, 500, 0, 20, 10, 6000,
        v_now - interval '1 hour', v_now + interval '5 days', 5::smallint,
        ARRAY['pre_loved']::text[], 'active', 'Concurrency seed'
      );

      PERFORM set_config('request.jwt.claims', json_build_object('sub', v_buyer::text, 'role', 'authenticated')::text, true);
      PERFORM set_config('request.jwt.claim.sub', v_buyer::text, true);
      v_v1 := public.issue_reward_coupon(v_camp, gen_random_uuid());
    END $$;
    SELECT id FROM buyu_rewards.reward_user_vouchers LIMIT 1;
  `);

  const voucherId = ids.split("\n").pop().trim();
  const adminId = "11111111-1111-4111-8111-111111111101";
  const buyerId = "11111111-1111-4111-8111-111111111102";
  const l1 = "11111111-1111-4111-8111-111111111104";
  const l3 = "11111111-1111-4111-8111-111111111114";
  const c1 = "11111111-1111-4111-8111-111111111106";
  const c2 = "11111111-1111-4111-8111-111111111107";

  // 3. Race 1: Two concurrent sessions attempt to reserve the SAME voucher on two different partial cart checkouts
  const [rA, rB] = await Promise.all([
    startSession(`
      BEGIN;
      SELECT set_config('request.jwt.claims', '{"sub":"${buyerId}","role":"authenticated"}', true);
      SELECT set_config('request.jwt.claim.sub', '${buyerId}', true);
      SELECT id FROM public.create_cart_checkout_atomic('conc-key-a-01', NULL, ARRAY['${c1}']::uuid[], '${voucherId}'::uuid);
      SELECT pg_sleep(0.25);
      COMMIT;
    `),
    startSession(`
      BEGIN;
      SELECT set_config('request.jwt.claims', '{"sub":"${buyerId}","role":"authenticated"}', true);
      SELECT set_config('request.jwt.claim.sub', '${buyerId}', true);
      SELECT id FROM public.create_cart_checkout_atomic('conc-key-b-01', NULL, ARRAY['${c2}']::uuid[], '${voucherId}'::uuid);
      COMMIT;
    `),
  ]);

  const successes = [rA, rB].filter((r) => r.code === 0);
  const failures = [rA, rB].filter((r) => r.code !== 0);
  if (successes.length !== 1 || failures.length !== 1 || !failures[0].err.includes("COUPON_NOT_AVAILABLE")) {
    throw new Error(`Race 1 failed: ok=${successes.length}, fail=${failures.length}, err=${failures[0]?.err}`);
  }

  // 4. Race 2: Two concurrent duplicate payment callbacks on the winning discounted checkout
  const winningCsId = runSql(`SELECT id FROM public.checkout_sessions WHERE discount_sen = 300 LIMIT 1;`);
  runSql(`UPDATE public.checkout_sessions SET bill_creation_state = 'ready', bill_code = 'BILL-CONC-1' WHERE id = '${winningCsId}';`);

  const [pA, pB] = await Promise.all([
    startSession(`
      BEGIN;
      SELECT public.confirm_checkout_payment_atomic('${winningCsId}', 'BILL-CONC-1', 'TX-CONC-1', 800, '{}'::jsonb);
      SELECT pg_sleep(0.15);
      COMMIT;
    `),
    startSession(`
      BEGIN;
      SELECT public.confirm_checkout_payment_atomic('${winningCsId}', 'BILL-CONC-1', 'TX-CONC-1', 800, '{}'::jsonb);
      COMMIT;
    `),
  ]);

  if (pA.code !== 0 || pB.code !== 0) {
    throw new Error(`Race 2 failed: A=${pA.err}, B=${pB.err}`);
  }
  const pickOutcome = (raw) => raw.split(/\r?\n/).map((s) => s.trim()).find((s) => s && s !== "BEGIN" && s !== "COMMIT");
  const outcomes = [pickOutcome(pA.out), pickOutcome(pB.out)].sort();
  if (outcomes[0] !== "already_paid" || outcomes[1] !== "confirmed_paid") {
    throw new Error(`Expected [already_paid, confirmed_paid], got ${JSON.stringify(outcomes)}`);
  }

  // 5. Race 3: Concurrent payment confirmation vs nonpayment release on a second discounted checkout
  const v2 = runSql(`
    DO $$
    DECLARE
      v_buyer uuid := '${buyerId}';
      v_camp uuid := (SELECT id FROM buyu_rewards.reward_voucher_campaigns LIMIT 1);
      v_id uuid;
      v_cs uuid;
    BEGIN
      PERFORM set_config('request.jwt.claims', json_build_object('sub', v_buyer::text, 'role', 'authenticated')::text, true);
      PERFORM set_config('request.jwt.claim.sub', v_buyer::text, true);
      v_id := public.issue_reward_coupon(v_camp, gen_random_uuid());
      DELETE FROM public.cart_items WHERE user_id = v_buyer;
      INSERT INTO public.cart_items (user_id, listing_id, quantity) VALUES (v_buyer, '${l1}', 1);
      SELECT id INTO v_cs FROM public.create_cart_checkout_atomic('conc-race3-01', NULL, NULL, v_id);
      UPDATE public.checkout_sessions SET bill_creation_state = 'ready', bill_code = 'BILL-CONC-3' WHERE id = v_cs;
    END $$;
    SELECT id FROM public.checkout_sessions WHERE bill_code = 'BILL-CONC-3' LIMIT 1;
  `).split("\n").pop().trim();

  const [confRes, relRes] = await Promise.all([
    startSession(`
      BEGIN;
      SELECT public.confirm_checkout_payment_atomic('${v2}', 'BILL-CONC-3', 'TX-CONC-3', 800, '{}'::jsonb);
      SELECT pg_sleep(0.15);
      COMMIT;
    `),
    startSession(`
      BEGIN;
      SELECT public.release_reserved_coupon_after_nonpayment_atomic(
        '${v2}', 'provider_bill_final_nonpayment', 'BILL-CONC-3', clock_timestamp(),
        '{"bill_finality_confirmed":true,"unfiltered_transactions_checked":true,"has_paid_or_pending":false}'::jsonb
      );
      COMMIT;
    `),
  ]);
  if (confRes.code !== 0 || relRes.code === 0) {
    throw new Error(`Race 3 failed: conf=${confRes.code} (${confRes.err}) rel=${relRes.code} (${relRes.err})`);
  }
  if (!relRes.err.includes("CHECKOUT_PAYMENT_ACTIVE_OR_REVIEW") && !relRes.err.includes("NONPAYMENT_NOT_CONCLUSIVE")) {
    throw new Error(`Race 3 unexpected release error: ${relRes.err}`);
  }

  // 6. Race 4: Concurrent duplicate exceptional replacement issuance on resolved checkout
  runSql(`UPDATE public.orders SET status = 'completed', completed_at = clock_timestamp() WHERE checkout_session_id = '${winningCsId}';`);
  const [repA, repB] = await Promise.all([
    startSession(`
      BEGIN;
      SELECT set_config('request.jwt.claims', '{"sub":"${adminId}","role":"authenticated"}', true);
      SELECT set_config('request.jwt.claim.sub', '${adminId}', true);
      SELECT public.admin_issue_replacement_reward_coupon('${voucherId}', gen_random_uuid(), 'Race replacement A');
      SELECT pg_sleep(0.15);
      COMMIT;
    `),
    startSession(`
      BEGIN;
      SELECT set_config('request.jwt.claims', '{"sub":"${adminId}","role":"authenticated"}', true);
      SELECT set_config('request.jwt.claim.sub', '${adminId}', true);
      SELECT public.admin_issue_replacement_reward_coupon('${voucherId}', gen_random_uuid(), 'Race replacement B');
      COMMIT;
    `),
  ]);
  const repOk = [repA, repB].filter((r) => r.code === 0);
  const repFail = [repA, repB].filter((r) => r.code !== 0);
  if (repOk.length !== 1 || repFail.length !== 1 || !repFail[0].err.includes("already been issued")) {
    throw new Error(`Race 4 failed: ok=${repOk.length}, fail=${repFail.length}, err=${repFail[0]?.err}`);
  }

  // 7. Race 5 (Cross-operation lock order): Same buyer + overlapping listing (l1)
  //    Session A creates a new discounted cart checkout on l1 while Session B confirms payment on an existing discounted checkout on l1.
  //    With unified subject-lock-first ordering, both serialize cleanly with ZERO deadlock (40P01).
  const race5Setup = runSql(`
    DO $$
    DECLARE
      v_buyer uuid := '${buyerId}';
      v_camp uuid := (SELECT id FROM buyu_rewards.reward_voucher_campaigns LIMIT 1);
      v_va uuid;
      v_vb uuid;
      v_cs_a uuid;
    BEGIN
      PERFORM set_config('request.jwt.claims', json_build_object('sub', v_buyer::text, 'role', 'authenticated')::text, true);
      PERFORM set_config('request.jwt.claim.sub', v_buyer::text, true);
      v_va := public.issue_reward_coupon(v_camp, gen_random_uuid());
      v_vb := public.issue_reward_coupon(v_camp, gen_random_uuid());
      DELETE FROM public.cart_items WHERE user_id = v_buyer;
      INSERT INTO public.cart_items (user_id, listing_id, quantity) VALUES (v_buyer, '${l1}', 1);
      SELECT id INTO v_cs_a FROM public.create_cart_checkout_atomic('conc-race5-pay', NULL, NULL, v_va);
      UPDATE public.checkout_sessions SET bill_creation_state = 'ready', bill_code = 'BILL-RACE5' WHERE id = v_cs_a;
      INSERT INTO public.cart_items (user_id, listing_id, quantity) VALUES (v_buyer, '${l1}', 1);
    END $$;
    SELECT (SELECT id FROM public.checkout_sessions WHERE bill_code = 'BILL-RACE5')
        || '|' || (SELECT id FROM buyu_rewards.reward_user_vouchers WHERE status = 'available' ORDER BY issued_at DESC LIMIT 1);
  `).split("\n").pop().trim();
  const [race5CsId, race5VoucherB] = race5Setup.split("|");

  const [crossCreate, crossConfirm] = await Promise.all([
    startSession(`
      BEGIN;
      SELECT set_config('request.jwt.claims', '{"sub":"${buyerId}","role":"authenticated"}', true);
      SELECT set_config('request.jwt.claim.sub', '${buyerId}', true);
      SELECT id FROM public.create_cart_checkout_atomic('conc-race5-create', NULL, NULL, '${race5VoucherB}'::uuid);
      SELECT pg_sleep(0.15);
      COMMIT;
    `),
    startSession(`
      BEGIN;
      SELECT public.confirm_checkout_payment_atomic('${race5CsId}', 'BILL-RACE5', 'TX-RACE5', 800, '{}'::jsonb);
      COMMIT;
    `),
  ]);
  if (crossCreate.code !== 0 || crossConfirm.code !== 0) {
    throw new Error(`Race 5 (cross-op lock order) failed/deadlocked: create=${crossCreate.err} | confirm=${crossConfirm.err}`);
  }

  // 8. Race 6 (Concurrent subsidy recovery): Two child orders from two different sellers sharing ONE discounted checkout
  //    finalize their refunds concurrently and serialize cleanly in guard_subsidy_recovery.
  const race6Setup = runSql(`
    DO $$
    DECLARE
      v_buyer uuid := '${buyerId}';
      v_admin uuid := '${adminId}';
      v_camp uuid := (SELECT id FROM buyu_rewards.reward_voucher_campaigns LIMIT 1);
      v_v uuid;
      v_cs uuid;
      v_o1 uuid;
      v_o2 uuid;
      v_d1 uuid;
      v_d2 uuid;
      v_r1 uuid;
      v_r2 uuid;
      v_t1 uuid;
      v_t2 uuid;
    BEGIN
      PERFORM set_config('request.jwt.claims', json_build_object('sub', v_buyer::text, 'role', 'authenticated')::text, true);
      PERFORM set_config('request.jwt.claim.sub', v_buyer::text, true);
      v_v := public.issue_reward_coupon(v_camp, gen_random_uuid());
      DELETE FROM public.cart_items WHERE user_id = v_buyer;
      INSERT INTO public.cart_items (user_id, listing_id, quantity) VALUES (v_buyer, '${l1}', 1), (v_buyer, '${l3}', 1);
      SELECT id INTO v_cs FROM public.create_cart_checkout_atomic('conc-race6-multi', NULL, NULL, v_v);
      UPDATE public.checkout_sessions SET bill_creation_state = 'ready', bill_code = 'BILL-RACE6' WHERE id = v_cs;
      PERFORM public.confirm_checkout_payment_atomic(v_cs, 'BILL-RACE6', 'TX-RACE6', 1800, '{}'::jsonb);

      SELECT id INTO v_o1 FROM public.orders WHERE checkout_session_id = v_cs ORDER BY id ASC LIMIT 1;
      SELECT id INTO v_o2 FROM public.orders WHERE checkout_session_id = v_cs ORDER BY id DESC LIMIT 1;
      UPDATE public.orders SET status = 'disputed' WHERE id IN (v_o1, v_o2);
      INSERT INTO public.order_disputes (dispute_code, order_id, opened_by, reporter_role, reason, reason_code, description, status, previous_order_status)
      VALUES ('DSP-R6-1', v_o1, v_buyer, 'buyer', 'Item damaged in Race 6 A', 'other', 'Concurrent subsidy recovery A', 'open', 'paid') RETURNING id INTO v_d1;
      INSERT INTO public.order_disputes (dispute_code, order_id, opened_by, reporter_role, reason, reason_code, description, status, previous_order_status)
      VALUES ('DSP-R6-2', v_o2, v_buyer, 'buyer', 'Item damaged in Race 6 B', 'other', 'Concurrent subsidy recovery B', 'open', 'paid') RETURNING id INTO v_d2;

      PERFORM set_config('request.jwt.claims', json_build_object('sub', v_admin::text, 'role', 'authenticated')::text, true);
      PERFORM set_config('request.jwt.claim.sub', v_admin::text, true);
      PERFORM public.admin_mark_dispute_under_review_atomic(v_d1, 'R6A');
      PERFORM public.admin_mark_dispute_under_review_atomic(v_d2, 'R6B');
      PERFORM public.admin_resolve_order_dispute_atomic(v_d1, 'full_refund', 'Approved full refund for Race 6 order A subsidy recovery test.', NULL, 'R6A', false, false);
      PERFORM public.admin_resolve_order_dispute_atomic(v_d2, 'full_refund', 'Approved full refund for Race 6 order B subsidy recovery test.', NULL, 'R6B', false, false);

      SELECT id INTO v_r1 FROM public.order_refunds WHERE dispute_id = v_d1;
      SELECT id INTO v_r2 FROM public.order_refunds WHERE dispute_id = v_d2;
      SELECT attempt_token INTO v_t1 FROM public.claim_order_refund_execution_atomic(v_r1, v_admin);
      SELECT attempt_token INTO v_t2 FROM public.claim_order_refund_execution_atomic(v_r2, v_admin);
      PERFORM public.record_provider_attempt_outcome_atomic(v_t1, 'succeeded', 'SIM-RFD-R6A', NULL);
      PERFORM public.record_provider_attempt_outcome_atomic(v_t2, 'succeeded', 'SIM-RFD-R6B', NULL);
    END $$;
    SELECT string_agg(r.id || ':' || r.attempt_token || ':' || a.simulation_ref, '|')
    FROM public.order_refunds r
    JOIN public.financial_execution_attempts a ON a.attempt_token = r.attempt_token
    WHERE a.simulation_ref IN ('SIM-RFD-R6A', 'SIM-RFD-R6B');
  `).split("\n").pop().trim();

  const [rf1, rf2] = race6Setup.split("|").map((s) => s.split(":"));
  const [recA, recB] = await Promise.all([
    startSession(`
      BEGIN;
      SELECT public.finalize_order_refund_atomic('${rf1[0]}', '${rf1[1]}', 'succeeded', '${rf1[2]}', NULL);
      SELECT pg_sleep(0.15);
      COMMIT;
    `),
    startSession(`
      BEGIN;
      SELECT public.finalize_order_refund_atomic('${rf2[0]}', '${rf2[1]}', 'succeeded', '${rf2[2]}', NULL);
      COMMIT;
    `),
  ]);
  if (recA.code !== 0 || recB.code !== 0) {
    throw new Error(`Race 6 (concurrent subsidy recovery) failed: A=${recA.err} | B=${recB.err}`);
  }
  const totalRecovered = runSql(`
    SELECT sum(recovered_sen) FROM buyu_rewards.reward_subsidy_recoveries
    WHERE checkout_session_id = (SELECT id FROM public.checkout_sessions WHERE bill_code = 'BILL-RACE6');
  `);
  if (totalRecovered !== "300") {
    throw new Error(`Expected total concurrent subsidy recovery = 300 sen, got ${totalRecovered}`);
  }

  console.log("R05_CONCURRENCY_AND_ROLE_CHECKS_PASS");
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
