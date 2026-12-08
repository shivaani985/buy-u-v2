param([string]$LabPath = 'C:\Users\user\AppData\Local\Temp\buyu-r02b-4b753323')
$ErrorActionPreference = 'Stop'
$root = Split-Path -Parent $PSScriptRoot
$lab = (Get-Item -LiteralPath $LabPath).FullName
$bin = Join-Path $env:USERPROFILE 'Downloads\postgresql-17.12-1-windows-x64-binaries\pgsql\bin'
$psql = Join-Path $bin 'psql.exe'
$pgCtl = Join-Path $bin 'pg_ctl.exe'
$config = Get-Content -LiteralPath "$lab/data/postgresql.conf" -Raw
$port = [regex]::Match($config, '(?m)^port = (\d+)\s*$').Groups[1].Value
if ((Split-Path -Parent $lab) -ne (Join-Path $env:LOCALAPPDATA 'Temp') -or
    (Split-Path -Leaf $lab) -notmatch '^buyu-r02b-[a-f0-9]{8}$' -or -not $port -or
    $config -notmatch "(?m)^listen_addresses = '127\.0\.0\.1'\s*$") { throw 'Use the approved localhost lab.' }
foreach ($file in @($psql,$pgCtl,"$lab/local-test-password")) {
    if (-not (Test-Path -LiteralPath $file)) { throw "Missing prerequisite: $file" }
}
$savedEnv = @{}
$keys = @('PGHOST','PGHOSTADDR','PGPORT','PGDATABASE','PGUSER','PGSSLMODE','PGOPTIONS','PGPASSWORD','PGSERVICE')
foreach ($key in $keys) { $savedEnv[$key] = [Environment]::GetEnvironmentVariable($key,'Process') }
$scratch = 'rewards_seq_' + [guid]::NewGuid().ToString('N').Substring(0,8)
$started = $false
$created = $false
function Sql { $result = & $psql -X -w -v ON_ERROR_STOP=1 @args; if ($LASTEXITCODE -ne 0) { throw "Local SQL failed ($LASTEXITCODE)." }; $result }
function File([string]$name) { Sql -f (Join-Path $root "docs/sql/$name") }
function Check([string]$query) { if ((Sql -At -c $query) -ne 't') { throw "Local assertion failed: $query" } }
try {
    $env:PGHOST='127.0.0.1'; $env:PGHOSTADDR='127.0.0.1'; $env:PGPORT=$port
    $env:PGDATABASE='rewards_baseline'; $env:PGUSER='postgres'; $env:PGSSLMODE='disable'
    $env:PGOPTIONS='-c search_path=public,extensions -c statement_timeout=30000 -c lock_timeout=1000'
    Remove-Item Env:PGSERVICE -ErrorAction SilentlyContinue
    $env:PGPASSWORD=(Get-Content -LiteralPath "$lab/local-test-password" -Raw).Trim()
    & $pgCtl -D "$lab/data" status | Out-Null
    if ($LASTEXITCODE -eq 3) {
        # Isolate native handles so PostgreSQL cannot hold PowerShell's output pipe open.
        $launch = Start-Process -FilePath $pgCtl -ArgumentList '-D',"`"$lab/data`"",'-l',"`"$lab/server.log`"",'-w','start' -WindowStyle Hidden -PassThru -RedirectStandardOutput "$lab/start.out" -RedirectStandardError "$lab/start.err"
        if (-not $launch.WaitForExit(20000) -or $launch.ExitCode -ne 0) { throw 'Local PostgreSQL start failed.' }
        $started=$true
    } elseif ($LASTEXITCODE -ne 0) { throw 'Local PostgreSQL status failed.' }
    Check "SELECT host(inet_server_addr())='127.0.0.1' AND inet_server_port()=$port AND current_database()='rewards_baseline' AND NOT EXISTS(SELECT 1 FROM auth.users) AND NOT EXISTS(SELECT 1 FROM public.orders) AND NOT EXISTS(SELECT 1 FROM buyu_rewards.reward_point_ledger) AND to_regclass('buyu_rewards.initial_points_activation') IS NULL;"
    Sql -c "CREATE DATABASE $scratch TEMPLATE rewards_baseline;"
    $created=$true; $env:PGDATABASE=$scratch
    if ((Sql -At -c "SELECT to_regprocedure('buyu_rewards.point_balance(uuid)') IS NULL;") -eq 't') { File 'rewards-r02b-points.sql' }
    File 'rewards-r03-coupons.sql'
    File 'rewards-r04-read-model.sql'
    File 'rewards-r05-checkout-financials.sql'
    File 'rewards-r06-sandbox-and-ops.sql'
    # Fingerprint every installed function except the one authorised correction.
    $fingerprint = "SELECT md5(string_agg(p.oid::text||pg_get_functiondef(p.oid)||coalesce(p.proacl::text,''),'' ORDER BY p.oid)) FROM pg_proc p JOIN pg_namespace n ON n.oid=p.pronamespace WHERE n.nspname IN('public','buyu_rewards','auth') AND p.prokind='f' AND p.oid<>'buyu_rewards.register_sandbox_campaign()'::regprocedure;"
    $before=Sql -At -c $fingerprint
    $security=Sql -At -c "SELECT concat(proowner,prosecdef,proconfig,proacl) FROM pg_proc WHERE oid='buyu_rewards.register_sandbox_campaign()'::regprocedure;"
    File 'rewards-sandbox-sequencing-correction.sql'
    if ((Sql -At -c $fingerprint) -ne $before -or
        (Sql -At -c "SELECT concat(proowner,prosecdef,proconfig,proacl) FROM pg_proc WHERE oid='buyu_rewards.register_sandbox_campaign()'::regprocedure;") -ne $security) { throw 'Unrelated function or security drift.' }
    Write-Output 'FUNCTION_AND_SECURITY_PARITY_PASS'
    File 'rewards-r06-sandbox-and-ops.verify.sql'
    File 'rewards-r06-stage1-points-activate.sql'
    File 'rewards-sandbox-sequencing.verify.sql'
    File 'rewards-r06-stage2-coupons-activate.sql'
    File 'rewards-sandbox-sequencing.verify.sql'
    # The actual unchanged Stage 3 script must fail, and its transaction must roll back.
    & $psql -X -w -v ON_ERROR_STOP=1 -f (Join-Path $root 'docs/sql/rewards-r06-stage3-checkout-activate.sql')
    if ($LASTEXITCODE -eq 0) { throw 'Stage 3 accepted missing durable evidence.' }
    Check "SELECT points_capture AND coupon_issuance AND NOT discounted_checkout FROM buyu_rewards.policy();"
    Check "SELECT NOT EXISTS(SELECT 1 FROM auth.users) AND NOT EXISTS(SELECT 1 FROM public.orders) AND NOT EXISTS(SELECT 1 FROM buyu_rewards.reward_point_ledger) AND NOT EXISTS(SELECT 1 FROM buyu_rewards.reward_user_vouchers) AND NOT EXISTS(SELECT 1 FROM buyu_rewards.sandbox_verification_allowlist);"
    Write-Output 'STAGE3_FAIL_CLOSED_AND_ROLLBACK_CLEANUP_PASS'
} finally {
    try {
        if ($created) { $env:PGDATABASE='rewards_baseline'; Sql -c "DROP DATABASE $scratch WITH (FORCE);" }
    } finally {
        if ($started) { & $pgCtl -D "$lab/data" -m fast -w stop; if ($LASTEXITCODE -ne 0) { Write-Error 'Local PostgreSQL shutdown failed.' } }
        foreach ($key in $keys) { [Environment]::SetEnvironmentVariable($key,$savedEnv[$key],'Process') }
    }
}
Write-Output 'SANDBOX_SEQUENCING_SUITE_PASS'
