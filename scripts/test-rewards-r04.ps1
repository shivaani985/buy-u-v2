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
    throw 'Use the reviewed localhost PostgreSQL lab.'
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
$scratch = 'rewards_r04_' + [guid]::NewGuid().ToString('N').Substring(0,8)
$started = $false
$created = $false

function Invoke-TestSql {
    & $psql -X -w -v ON_ERROR_STOP=1 @args
    if ($LASTEXITCODE -ne 0) { throw "Local psql failed ($LASTEXITCODE)." }
}

Push-Location $root
try {
    & $pgCtl -D "$lab/data" status | Out-Null
    if ($LASTEXITCODE -eq 3) {
        & $pgCtl -D "$lab/data" -l "$lab/server.log" -w start
        if ($LASTEXITCODE -ne 0) { throw 'Local PostgreSQL start failed.' }
        $started = $true
    } elseif ($LASTEXITCODE -ne 0) { throw 'Local PostgreSQL status failed.' }

    $safe = Invoke-TestSql -At -c "SELECT host(inet_server_addr())='127.0.0.1' AND current_database()='rewards_baseline' AND NOT EXISTS (SELECT 1 FROM auth.users) AND NOT EXISTS (SELECT 1 FROM public.orders) AND NOT EXISTS (SELECT 1 FROM buyu_rewards.reward_point_ledger) AND to_regclass('buyu_rewards.initial_points_activation') IS NULL;"
    if ($safe -ne 't') { throw 'Unexpected local baseline.' }
    Invoke-TestSql -c "CREATE DATABASE $scratch TEMPLATE rewards_baseline;"
    $created = $true
    $env:PGDATABASE = $scratch
    if ((Invoke-TestSql -At -c "SELECT to_regprocedure('buyu_rewards.point_balance(uuid)') IS NULL;") -eq 't') {
        Invoke-TestSql -f 'docs/sql/rewards-r02b-points.sql'
    }
    Invoke-TestSql -f 'docs/sql/rewards-r03-coupons.sql'
    Invoke-TestSql -f 'docs/sql/rewards-r04-read-model.sql'
    & node scripts/rewards-r04-browser.mjs $psql
    if ($LASTEXITCODE -ne 0) { throw 'R04 browser or database authorization checks failed.' }
} finally {
    try {
        if ($created) {
            $env:PGDATABASE = 'rewards_baseline'
            Invoke-TestSql -c "DROP DATABASE $scratch WITH (FORCE);"
        }
    } finally {
        Pop-Location
        Remove-Item Env:PGPASSWORD -ErrorAction SilentlyContinue
        if ($started) {
            & $pgCtl -D "$lab/data" -m fast -w stop
            if ($LASTEXITCODE -ne 0) { throw 'Local PostgreSQL shutdown failed.' }
        }
    }
}

Push-Location $root
try {
    & node node_modules/typescript/bin/tsc --noEmit
    if ($LASTEXITCODE -ne 0) { throw 'TypeScript failed.' }
    $lintTargets = @(
        'src/app/rewards','src/app/admin/rewards','src/components/rewards','src/lib/rewards.ts','src/lib/landing-access.ts',
        'src/components/layout/SiteHeader.tsx','src/components/admin/layout/admin-nav.ts','scripts/rewards-r04-browser.mjs'
    )
    & node node_modules/eslint/bin/eslint.js @lintTargets
    if ($LASTEXITCODE -ne 0) { throw 'R04 lint failed.' }
    & node --test 'scripts/*.test.mjs'
    if ($LASTEXITCODE -ne 0) { throw 'Regression suite failed.' }
} finally {
    Pop-Location
}
