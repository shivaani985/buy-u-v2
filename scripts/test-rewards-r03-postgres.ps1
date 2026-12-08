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
$scratch = 'rewards_r03_' + [guid]::NewGuid().ToString('N').Substring(0,8)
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
    Invoke-TestFile 'rewards-r03-coupons.verify.sql'
    Confirm-TestState "SELECT NOT EXISTS (SELECT 1 FROM auth.users) AND NOT EXISTS (SELECT 1 FROM buyu_rewards.reward_voucher_campaigns) AND NOT EXISTS (SELECT 1 FROM buyu_rewards.reward_user_vouchers) AND NOT EXISTS (SELECT 1 FROM buyu_rewards.reward_point_ledger) AND to_regclass('buyu_rewards.initial_points_activation') IS NULL;"
    Invoke-TestFile 'rewards-r03-coupons.rollback.sql'
    Confirm-TestState "SELECT to_regprocedure('public.issue_reward_coupon(uuid,uuid)') IS NULL AND to_regprocedure('buyu_rewards.point_balance(uuid)') IS NOT NULL;"
    Invoke-TestFile 'rewards-r03-coupons.sql'
    & node (Join-Path $root 'scripts/rewards-r03-postgres-concurrency.mjs') $psql
    if ($LASTEXITCODE -ne 0) { throw 'R03 concurrency or role checks failed.' }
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

Push-Location $root
try {
    & node --test 'scripts/*.test.mjs'
    if ($LASTEXITCODE -ne 0) { throw 'Regression suite failed.' }
} finally {
    Pop-Location
}
