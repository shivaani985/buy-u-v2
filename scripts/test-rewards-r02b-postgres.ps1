param([Parameter(Mandatory)][string]$LabPath)

$ErrorActionPreference = 'Stop'
$root = Split-Path -Parent $PSScriptRoot
$bin = Join-Path $env:USERPROFILE 'Downloads\postgresql-17.12-1-windows-x64-binaries\pgsql\bin'
$lab = (Get-Item -LiteralPath $LabPath).FullName
if ((Split-Path -Parent $lab) -ne (Join-Path $env:LOCALAPPDATA 'Temp') -or
    (Split-Path -Leaf $lab) -notmatch '^buyu-r02b-[a-f0-9]{8}$') {
    throw 'Use a dedicated Buy-U local test directory.'
}
$pgCtl = Join-Path $bin 'pg_ctl.exe'
$psql = Join-Path $bin 'psql.exe'
$config = Get-Content -LiteralPath "$lab/data/postgresql.conf" -Raw
$port = [regex]::Match($config, '(?m)^port = (\d+)\s*$').Groups[1].Value
if (-not $port -or $config -notmatch "(?m)^listen_addresses = '127\.0\.0\.1'\s*$") {
    throw 'Cluster is not configured for a dedicated localhost port.'
}
$env:PGHOST = '127.0.0.1'
$env:PGHOSTADDR = '127.0.0.1'
$env:PGPORT = $port
$env:PGDATABASE = 'rewards_baseline'
$env:PGUSER = 'postgres'
$env:PGSSLMODE = 'disable'
$env:PGOPTIONS = '-c search_path=public,extensions'
$env:PGPASSWORD = (Get-Content -LiteralPath "$lab/local-test-password" -Raw).Trim()
Remove-Item Env:PGSERVICE -ErrorAction SilentlyContinue

function Invoke-TestSql {
    & $psql -X -w -v ON_ERROR_STOP=1 @args
    if ($LASTEXITCODE -ne 0) { throw "Local psql failed ($LASTEXITCODE)" }
}
function Invoke-TestFile([string]$Name) {
    Invoke-TestSql -f (Join-Path $root "docs/sql/$Name")
}
function Confirm-TestState([string]$Query) {
    if ((Invoke-TestSql -At -c $Query) -ne 't') { throw "Local check failed: $Query" }
}

try {
    & $pgCtl -D "$lab/data" status | Out-Null
    if ($LASTEXITCODE -eq 3) {
        & $pgCtl -D "$lab/data" -l "$lab/server.log" -w start
        if ($LASTEXITCODE -ne 0) { throw 'Local PostgreSQL start failed' }
    } elseif ($LASTEXITCODE -ne 0) { throw 'Local PostgreSQL status failed' }

    Confirm-TestState "SELECT host(inet_server_addr())='127.0.0.1' AND current_database()='rewards_baseline' AND NOT EXISTS(SELECT 1 FROM auth.users) AND NOT EXISTS(SELECT 1 FROM public.orders) AND NOT EXISTS(SELECT 1 FROM buyu_rewards.reward_point_ledger) AND to_regclass('buyu_rewards.initial_points_activation') IS NULL AND to_regprocedure('buyu_rewards.reconcile_member_points(uuid)') IS NULL;"
    Invoke-TestSql -c 'DROP DATABASE IF EXISTS rewards_empty_rollback;'
    Invoke-TestSql -c 'DROP DATABASE IF EXISTS rewards_concurrency;'
    Invoke-TestSql -c 'CREATE DATABASE rewards_empty_rollback TEMPLATE rewards_baseline;'
    Invoke-TestSql -c 'CREATE DATABASE rewards_concurrency TEMPLATE rewards_baseline;'

    $env:PGDATABASE = 'rewards_empty_rollback'
    Invoke-TestFile 'rewards-r02a-foundation.rollback.sql'
    Confirm-TestState "SELECT to_regnamespace('buyu_rewards') IS NULL AND NOT EXISTS(SELECT 1 FROM pg_attribute WHERE attrelid='public.profiles'::regclass AND attname='reward_subject_id' AND NOT attisdropped);"
    Invoke-TestFile 'rewards-r02a-foundation.verify.sql'
    Confirm-TestState "SELECT to_regnamespace('buyu_rewards') IS NULL AND NOT EXISTS(SELECT 1 FROM auth.users) AND NOT EXISTS(SELECT 1 FROM public.orders);"
    Invoke-TestFile 'rewards-r02a-foundation.sql'
    Invoke-TestFile 'rewards-r02a-foundation.post-install.verify.sql'
    'PASS R02A runtime, cleanup and installation'

    $env:PGDATABASE = 'rewards_baseline'
    Invoke-TestFile 'rewards-r02b-points.verify.sql'
    Confirm-TestState "SELECT to_regprocedure('buyu_rewards.reconcile_member_points(uuid)') IS NULL AND to_regclass('buyu_rewards.initial_points_activation') IS NULL AND NOT EXISTS(SELECT 1 FROM auth.users) AND NOT EXISTS(SELECT 1 FROM public.orders) AND NOT EXISTS(SELECT 1 FROM buyu_rewards.reward_point_ledger);"
    'PASS R02B single-session runtime and cleanup'

    $env:PGDATABASE = 'rewards_concurrency'
    Invoke-TestFile 'rewards-r02b-points.sql'
    & node (Join-Path $root 'scripts/rewards-r02b-postgres-concurrency.mjs') $psql
    if ($LASTEXITCODE -ne 0) { throw 'Two-session concurrency tests failed' }
    $guard = & $psql -X -w -v ON_ERROR_STOP=1 -v VERBOSITY=verbose -f (Join-Path $root 'docs/sql/rewards-r02b-points.rollback.sql') 2>&1
    if ($LASTEXITCODE -eq 0 -or ($guard -join [Environment]::NewLine) -notmatch '55000.*rollback refused') {
        throw 'Populated R02B rollback did not refuse'
    }
    Confirm-TestState 'SELECT EXISTS(SELECT 1 FROM buyu_rewards.reward_point_ledger);'
    'PASS R02B populated rollback refused and history retained'

    $env:PGDATABASE = 'rewards_empty_rollback'
    Invoke-TestFile 'rewards-r02b-points.sql'
    Invoke-TestFile 'rewards-r02b-points.rollback.sql'
    Confirm-TestState "SELECT to_regprocedure('buyu_rewards.reconcile_member_points(uuid)') IS NULL AND to_regclass('buyu_rewards.reward_point_ledger') IS NOT NULL;"
    'PASS R02B empty rollback preserved R02A'
} finally {
    Remove-Item Env:PGPASSWORD -ErrorAction SilentlyContinue
    & $pgCtl -D "$lab/data" -m fast -w stop
    if ($LASTEXITCODE -ne 0) { throw 'Local PostgreSQL shutdown failed' }
}
