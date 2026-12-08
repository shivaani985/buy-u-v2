param([string]$LabPath = 'C:\Users\user\AppData\Local\Temp\buyu-r02b-4b753323')

$ErrorActionPreference = 'Stop'
$root = Split-Path -Parent $PSScriptRoot
$lab = (Get-Item -LiteralPath $LabPath).FullName
$bin = Join-Path $env:USERPROFILE 'Downloads\postgresql-17.12-1-windows-x64-binaries\pgsql\bin'
$pgCtl = Join-Path $bin 'pg_ctl.exe'
$psql = Join-Path $bin 'psql.exe'
$config = Get-Content -LiteralPath "$lab/data/postgresql.conf" -Raw
$port = [regex]::Match($config, '(?m)^port = (\d+)\s*$').Groups[1].Value
if ((Split-Path -Parent $lab) -ne (Join-Path $env:LOCALAPPDATA 'Temp') -or
    (Split-Path -Leaf $lab) -notmatch '^buyu-r02b-[a-f0-9]{8}$' -or
    -not $port -or $config -notmatch "(?m)^listen_addresses = '127\.0\.0\.1'\s*$") {
    throw 'Use the approved localhost PostgreSQL lab.'
}
$env:PGHOST = '127.0.0.1'
$env:PGHOSTADDR = '127.0.0.1'
$env:PGPORT = $port
$env:PGDATABASE = 'rewards_baseline'
$env:PGUSER = 'postgres'
$env:PGSSLMODE = 'disable'
$env:PGOPTIONS = '-c search_path=public,extensions'
Remove-Item Env:PGSERVICE -ErrorAction SilentlyContinue
$env:PGPASSWORD = (Get-Content -LiteralPath "$lab/local-test-password" -Raw).Trim()
$scratch = 'rewards_r05_' + [guid]::NewGuid().ToString('N').Substring(0,8)
$started = $false
$created = $false

function Invoke-TestSql {
    & $psql -X -w -v ON_ERROR_STOP=1 @args
    if ($LASTEXITCODE -ne 0) { throw "Local psql failed ($LASTEXITCODE)." }
}
function Invoke-TestFile([string]$Name) {
    Invoke-TestSql -f (Join-Path $root "docs/sql/$Name")
}
function Confirm-TestState([string]$Query) {
    if ((Invoke-TestSql -At -c $Query) -ne 't') { throw "Local assertion failed: $Query" }
}

try {
    & $pgCtl -D "$lab/data" status | Out-Null
    if ($LASTEXITCODE -eq 3) {
        & $pgCtl -D "$lab/data" -l "$lab/server.log" -w start
        if ($LASTEXITCODE -ne 0) { throw 'Local PostgreSQL start failed.' }
        $started = $true
    } elseif ($LASTEXITCODE -ne 0) { throw 'Local PostgreSQL status failed.' }

    Confirm-TestState "SELECT host(inet_server_addr())='127.0.0.1' AND inet_server_port()=$port AND current_database()='rewards_baseline' AND NOT EXISTS (SELECT 1 FROM auth.users) AND NOT EXISTS (SELECT 1 FROM public.orders) AND NOT EXISTS (SELECT 1 FROM buyu_rewards.reward_point_ledger) AND to_regclass('buyu_rewards.initial_points_activation') IS NULL;"
    Invoke-TestSql -c "CREATE DATABASE $scratch TEMPLATE rewards_baseline;"
    $created = $true
    $env:PGDATABASE = $scratch
    if ((Invoke-TestSql -At -c "SELECT to_regprocedure('buyu_rewards.point_balance(uuid)') IS NULL;") -eq 't') {
        Invoke-TestFile 'rewards-r02b-points.sql'
    }
    Invoke-TestFile 'rewards-r03-coupons.sql'
    # Verify pre-R04/R05 catalog state
    Invoke-TestSql -v 'r04_r05_installed=false' -c 'BEGIN READ ONLY;' -f (Join-Path $root 'docs/sql/rewards-r04-r05.hosted.catalog.sql') -c 'ROLLBACK;'
    Invoke-TestFile 'rewards-r04-read-model.sql'
    Invoke-TestFile 'rewards-r05-checkout-financials.sql'
    # Verify post-R04/R05 catalog state
    Invoke-TestSql -v 'r04_r05_installed=true' -c 'BEGIN READ ONLY;' -f (Join-Path $root 'docs/sql/rewards-r04-r05.hosted.catalog.sql') -c 'ROLLBACK;'
    Invoke-TestFile 'rewards-r05-checkout-financials.verify.sql'
    Confirm-TestState "SELECT NOT EXISTS (SELECT 1 FROM auth.users) AND NOT EXISTS (SELECT 1 FROM buyu_rewards.reward_subsidy_recoveries) AND NOT EXISTS (SELECT 1 FROM buyu_rewards.reward_voucher_replacements) AND to_regclass('buyu_rewards.initial_points_activation') IS NULL;"
    # Execute complete pre-activation rollback and verify exact pre-R05 fingerprints + ordinary checkout/payment/refund AFTER rollback!
    Invoke-TestFile 'rewards-r05-checkout-financials.rollback.sql'
    Confirm-TestState "SELECT to_regclass('buyu_rewards.reward_subsidy_recoveries') IS NULL AND to_regclass('buyu_rewards.reward_late_payment_resolutions') IS NULL AND to_regprocedure('public.create_cart_checkout_atomic(text,jsonb,uuid[])') IS NOT NULL AND to_regprocedure('public.create_cart_checkout_atomic(text,jsonb,uuid[],uuid)') IS NULL;"
    Confirm-TestState "SELECT NOT EXISTS (SELECT 1 FROM (VALUES
      ('buyu_rewards.guard_voucher()', 'ba00e27616dfd0c24426dc2f0843704d'),
      ('buyu_rewards.point_candidates(uuid,boolean,timestamptz,timestamptz,boolean)', '7507577a0c516ab6f5d56d2c9fc46cbc'),
      ('buyu_rewards.reconcile_member_points(uuid)', '21c34c9d0f7ba7e64576287aedcd93af'),
      ('buyu_rewards.reconcile_points_page(uuid,integer)', '66ad2d1f05761c7b9ec0cee4e6494319'),
      ('public.admin_resolve_order_dispute_atomic(uuid,text,text,integer,text,boolean,boolean)', '4b59b341e86cd7b350eb28e3bdf65dba'),
      ('public.confirm_checkout_payment_atomic(uuid,text,text,integer,jsonb)', 'ce5f0b18f2e7687a27b9415199578af7'),
      ('public.create_cart_checkout_atomic(text,jsonb,uuid[])', '7472ff93f37e4743d1608f6037f6a979'),
      ('public.create_offer_checkout_atomic(uuid,text)', '92d861d11ac30df51eae4bce5cb8ca37'),
      ('public.finalize_order_refund_atomic(uuid,uuid,text,text,text)', 'e925eb50b9b520e8d2cb88db11f81071'),
      ('public.record_provider_attempt_outcome_atomic(uuid,text,text,text)', '86de46183b416f556499c5d6bb556c78'),
      ('public.admin_reward_audit(integer)', '73a9d15a875ea23981b7eb20eeb4858f')
    ) e(sig, lf_hash) WHERE md5(replace(pg_get_functiondef(to_regprocedure(e.sig)), E'\r', '')) IS DISTINCT FROM e.lf_hash);"
    $postRollbackSql = @'
BEGIN;
DO $post_rollback$
DECLARE
  v_admin uuid := gen_random_uuid();
  v_buyer uuid := gen_random_uuid();
  v_seller uuid := gen_random_uuid();
  v_cat text := (SELECT id FROM public.categories LIMIT 1);
  v_area text := (SELECT id FROM public.collection_areas LIMIT 1);
  v_l uuid := gen_random_uuid();
  v_cs uuid;
  v_total integer;
  v_ord uuid;
  v_disp uuid;
  v_rfd uuid;
  v_tok uuid;
  v_now timestamptz := clock_timestamp();
BEGIN
  INSERT INTO auth.users (id, email, email_confirmed_at, raw_app_meta_data, raw_user_meta_data, aud, role) VALUES
    (v_admin, 'rb.admin@ums.edu.my', v_now - interval '5 days', '{"is_admin":true}'::jsonb, '{"full_name":"RB Admin","faculty":"FKI"}'::jsonb, 'authenticated', 'authenticated'),
    (v_buyer, 'rb.buyer@iluv.ums.edu.my', v_now - interval '5 days', '{}'::jsonb, '{"full_name":"RB Buyer","faculty":"FKI","matric_number":"RB000001"}'::jsonb, 'authenticated', 'authenticated'),
    (v_seller, 'rb.seller@iluv.ums.edu.my', v_now - interval '5 days', '{}'::jsonb, '{"full_name":"RB Seller","faculty":"FKI","matric_number":"RS000001"}'::jsonb, 'authenticated', 'authenticated');
  INSERT INTO public.admin_users (user_id, active) VALUES (v_admin, true) ON CONFLICT (user_id) DO UPDATE SET active = true;
  INSERT INTO public.listings (id, seller_id, title, description, kind, price_sen, quantity, reserved_quantity, status, category_id, collection_area_id, is_food, availability_mode)
  VALUES (v_l, v_seller, 'Post Rollback Item', 'Ordinary full-price item verified after R05 rollback', 'pre_loved', 1200, 5, 0, 'published', v_cat, v_area, false, 'ready');
  PERFORM set_config('request.jwt.claims', json_build_object('sub', v_buyer::text, 'role', 'authenticated')::text, true);
  PERFORM set_config('request.jwt.claim.sub', v_buyer::text, true);
  INSERT INTO public.cart_items (user_id, listing_id, quantity) VALUES (v_buyer, v_l, 1);
  SELECT id, total_paid_sen INTO STRICT v_cs, v_total FROM public.create_cart_checkout_atomic('post-rollback-01', NULL, NULL);
  IF v_total <> 1300 THEN RAISE EXCEPTION 'Post-rollback full-price checkout mismatch: %', v_total; END IF;
  UPDATE public.checkout_sessions SET bill_creation_state = 'ready', bill_code = 'BILL-RB-1' WHERE id = v_cs;
  IF public.confirm_checkout_payment_atomic(v_cs, 'BILL-RB-1', 'TX-RB-1', 1300, '{}'::jsonb) <> 'confirmed_paid' THEN
    RAISE EXCEPTION 'Post-rollback payment confirmation failed';
  END IF;
  SELECT id INTO STRICT v_ord FROM public.orders WHERE checkout_session_id = v_cs;
  UPDATE public.orders SET status = 'disputed' WHERE id = v_ord;
  INSERT INTO public.order_disputes (dispute_code, order_id, opened_by, reporter_role, reason, reason_code, description, status, previous_order_status)
  VALUES ('DSP-RB-1', v_ord, v_buyer, 'buyer', 'Item damaged on arrival', 'other', 'Post-rollback refund test', 'open', 'paid') RETURNING id INTO v_disp;
  PERFORM set_config('request.jwt.claims', json_build_object('sub', v_admin::text, 'role', 'authenticated')::text, true);
  PERFORM set_config('request.jwt.claim.sub', v_admin::text, true);
  PERFORM public.admin_mark_dispute_under_review_atomic(v_disp, 'Post-rollback review');
  PERFORM public.admin_resolve_order_dispute_atomic(v_disp, 'full_refund', 'Full refund verified after R05 rollback.', NULL, 'RB', false, false);
  SELECT id INTO STRICT v_rfd FROM public.order_refunds WHERE dispute_id = v_disp;
  SELECT attempt_token INTO STRICT v_tok FROM public.claim_order_refund_execution_atomic(v_rfd, v_admin);
  PERFORM public.record_provider_attempt_outcome_atomic(v_tok, 'succeeded', 'SIM-RFD-RB01', NULL);
  IF public.finalize_order_refund_atomic(v_rfd, v_tok, 'succeeded', 'SIM-RFD-RB01', NULL) <> 'succeeded' THEN
    RAISE EXCEPTION 'Post-rollback refund finalization failed';
  END IF;
  RAISE NOTICE 'POST_ROLLBACK_FUNCTIONAL_PASS';
END $post_rollback$;
ROLLBACK;
'@
    $postRollbackSql | & $psql -X -w -v ON_ERROR_STOP=1
    if ($LASTEXITCODE -ne 0) { throw "Post-rollback functional check failed ($LASTEXITCODE)." }
    Invoke-TestFile 'rewards-r05-checkout-financials.sql'
    & node (Join-Path $root 'scripts/rewards-r05-postgres-concurrency.mjs') $psql
    if ($LASTEXITCODE -ne 0) { throw 'R05 concurrency or role checks failed.' }
} finally {
    try {
        if ($created) {
            $env:PGDATABASE = 'rewards_baseline'
            Invoke-TestSql -c "DROP DATABASE $scratch WITH (FORCE);"
        }
    } finally {
        Remove-Item Env:PGPASSWORD -ErrorAction SilentlyContinue
        if ($started) {
            & $pgCtl -D "$lab/data" -m fast -w stop
            if ($LASTEXITCODE -ne 0) { throw 'Local PostgreSQL shutdown failed.' }
        }
    }
}
Write-Output 'R05_POSTGRES_SUITE_PASS'
