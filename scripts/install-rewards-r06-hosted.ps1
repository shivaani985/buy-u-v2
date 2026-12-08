param(
    [string]$PoolerHost = 'aws-1-ap-northeast-1.pooler.supabase.com',
    [switch]$CheckOnly
)

$ErrorActionPreference = 'Stop'
$root = Split-Path -Parent $PSScriptRoot
$reviewedRoot = 'C:\Users\user\.codex\worktrees\pre-rewards-baseline\Buy-U-v2'
$psql = 'C:\Users\user\Downloads\postgresql-17.12-1-windows-x64-binaries\pgsql\bin\psql.exe'
$sql = Join-Path $root 'docs\sql'
$r06Migration = Join-Path $sql 'rewards-r06-sandbox-and-ops.sql'
$catalog = Join-Path $sql 'rewards-r06.hosted.catalog.sql'

if ($root -ne $reviewedRoot) {
    throw 'Use the reviewed Buy-U Rewards worktree and branch.'
}
$gitCandidates = @(
    (Get-Command git.exe -CommandType Application -ErrorAction SilentlyContinue | Select-Object -First 1 -ExpandProperty Source)
    "$env:ProgramFiles\Git\cmd\git.exe"
    "$env:LOCALAPPDATA\Programs\Git\cmd\git.exe"
    "$env:ProgramFiles\WindowsApps\OpenAI.CodexPrimaryRuntime.v26-1123-915-0_26.1123.915.0_x64__3k8sg7r9htsxt\dependencies\native\git\cmd\git.exe"
)
$gitExe = $gitCandidates | Where-Object { [IO.Path]::IsPathRooted($_) -and (Test-Path -LiteralPath $_ -PathType Leaf) } | Select-Object -First 1
if (-not $gitExe) {
    throw 'Git executable was not found in the existing installation locations.'
}
$actualRoot = & $gitExe -C $root rev-parse --show-toplevel
if ($LASTEXITCODE -ne 0 -or -not $actualRoot -or [IO.Path]::GetFullPath($actualRoot) -ne $reviewedRoot) {
    throw 'Git could not verify the reviewed Buy-U Rewards worktree.'
}
$branch = & $gitExe -C $root branch --show-current
if ($LASTEXITCODE -ne 0 -or $branch -ne 'feature/buy-u-rewards') {
    throw 'Use the reviewed feature/buy-u-rewards branch.'
}

$approvedFiles = @{
    'rewards-r06-sandbox-and-ops.sql'          = 'B4D88C4A4820E2E030FA90046EE0863CCFA17F68280046AEE5565B2825AC7D7E'
    'rewards-r06-sandbox-teardown.sql'         = '607883BC6F0B46DD870622770336ADD704669D14B4A520C766126DE3CEF04696'
    'rewards-r06-stage1-points-activate.sql'   = '4B658DCEEDB1B7F908AEF8B8275D82C5E9319C9B1249D451B1B7E059F64FF79E'
    'rewards-r06-stage2-coupons-activate.sql'  = '21D0814D139F91DCA3575DC5420C1817CEE9BEEFF66FDC8CD197F79E965EAB72'
    'rewards-r06-stage3-checkout-activate.sql' = '50A2C33910075837F7EE27A7E6985619A5903F046FB52195E8BCD178AF45B9C3'
    'rewards-r06-emergency-disable.sql'        = 'AB21B3EAEF3304DC2DDE37D45E3CCC1B683CECEA482D44FAAB7EB751C6A4173B'
    'rewards-r06.hosted.catalog.sql'           = '07911982CEAED5F01F2594858E84A37776584976B6B3B6F070D5282A99157DAD'
}
foreach ($name in $approvedFiles.Keys) {
    if ((Get-FileHash -LiteralPath (Join-Path $sql $name) -Algorithm SHA256).Hash -ne $approvedFiles[$name]) {
        throw "R06 checksum mismatch: $name"
    }
}

if (-not (Test-Path -LiteralPath $psql -PathType Leaf)) {
    throw 'The reviewed PostgreSQL 17.12 client is unavailable.'
}
$psqlVersion = & $psql --version
if ($LASTEXITCODE -ne 0 -or $psqlVersion -notmatch '^psql \(PostgreSQL\) 17\.12(?:\s|$)') {
    throw 'The reviewed PostgreSQL 17.12 client could not be started.'
}
if ($PoolerHost -ne 'aws-1-ap-northeast-1.pooler.supabase.com') {
    throw 'Use the verified Buy-U Website Session pooler hostname.'
}

$r06Text = [IO.File]::ReadAllText($r06Migration).Replace([string][char]13, '')
$r06Body = [regex]::Match($r06Text, '(?ms)^-- BEGIN MIGRATION BODY\n(.*?)\n^-- END MIGRATION BODY$')
if (-not $r06Body.Success) { throw 'R06 migration body markers missing.' }

$catalogText = [IO.File]::ReadAllText($catalog).Replace([string][char]13, '')
$catalogBlock = [regex]::Match($catalogText, '(?s)DO \$r06_catalog\$.*?\$r06_catalog\$;')
if (-not $catalogBlock.Success) { throw 'Reviewed R06 hosted catalog verification block is missing.' }

$quietCheck = @'
DO $quiet_window$
BEGIN
  IF EXISTS (
    SELECT 1 FROM pg_catalog.pg_stat_activity
    WHERE datname = current_database()
      AND pid <> pg_backend_pid()
      AND state IN ('active', 'idle in transaction', 'idle in transaction (aborted)')
      AND coalesce(query, '') !~* 'pg_stat_activity'
      AND usename NOT IN ('supabase_admin', 'supabase_replication_admin', 'supabase_storage_admin', 'supabase_auth_admin')
      AND now() - query_start > interval '2 seconds'
  ) OR EXISTS (
    SELECT 1 FROM public.checkout_sessions WHERE updated_at >= now() - interval '2 minutes'
  ) OR EXISTS (
    SELECT 1 FROM public.order_refunds WHERE updated_at >= now() - interval '2 minutes'
  ) THEN
    RAISE EXCEPTION 'Quiet-window check failed: active transactions or recent checkout/refund activity detected';
  END IF;
END
$quiet_window$;
'@

$rehearsalSql = @"
SET application_name = 'buyu-r06-ddl-verifier';
BEGIN READ ONLY;
SET LOCAL statement_timeout = '5s';
$quietCheck
ROLLBACK;
SET statement_timeout = '15s';
SET idle_in_transaction_session_timeout = '10s';
SET transaction_timeout = '30s';
BEGIN;
SET LOCAL lock_timeout = '5s';
$($r06Body.Groups[1].Value.TrimEnd())
SET LOCAL search_path = public, extensions;
SELECT set_config('buyu_verify.r06_installed', 'true', true);
$($catalogBlock.Value)
SELECT 'R06_INSTALLED_PASS';
ROLLBACK;
"@

$atomicInstallSql = @"
BEGIN READ ONLY;
SET LOCAL statement_timeout = '5s';
$quietCheck
ROLLBACK;
SET statement_timeout = '15s';
SET idle_in_transaction_session_timeout = '10s';
SET transaction_timeout = '30s';
BEGIN;
SET LOCAL lock_timeout = '5s';
$($r06Body.Groups[1].Value.TrimEnd())
SET LOCAL search_path = public, extensions;
SELECT set_config('buyu_verify.r06_installed', 'true', true);
$($catalogBlock.Value)
SELECT 'R06_IN_TX_CATALOG_PASS';
COMMIT;
"@

if ($CheckOnly) {
    Write-Output 'PASS: worktree, branch, PostgreSQL 17.12, and all 7 pinned R06 SHA-256 hashes verified.'
    return
}

$conn = "host=$PoolerHost port=5432 dbname=postgres user=postgres.duwwlcpdidrxkixvflag sslmode=require connect_timeout=10"
$flags = @('-X', '-w', '-v', 'ON_ERROR_STOP=1', '-A', '-t', '-d', $conn)

function Invoke-RewardsPsql {
    param([string[]]$Arguments, [string]$InputSql)

    $start = New-Object Diagnostics.ProcessStartInfo
    $start.FileName = $psql
    $start.Arguments = (($flags + $Arguments | ForEach-Object { '"' + $_ + '"' }) -join ' ')
    $start.UseShellExecute = $false
    $start.CreateNoWindow = $true
    $start.RedirectStandardInput = $true
    $start.RedirectStandardOutput = $true
    $start.RedirectStandardError = $true
    foreach ($name in @('PGHOST', 'PGHOSTADDR', 'PGPORT', 'PGDATABASE', 'PGUSER', 'PGSERVICE', 'PGOPTIONS', 'PGSSLMODE')) {
        $start.EnvironmentVariables.Remove($name)
    }
    $secret = [Runtime.InteropServices.Marshal]::SecureStringToBSTR($password)
    try {
        $start.EnvironmentVariables['PGPASSWORD'] = [Runtime.InteropServices.Marshal]::PtrToStringBSTR($secret)
        $process = [Diagnostics.Process]::Start($start)
    } finally {
        $start.EnvironmentVariables.Remove('PGPASSWORD')
        [Runtime.InteropServices.Marshal]::ZeroFreeBSTR($secret)
    }

    $timer = [Diagnostics.Stopwatch]::StartNew()
    try {
        $stdout = $process.StandardOutput.ReadToEndAsync()
        $stderr = $process.StandardError.ReadToEndAsync()
        if ($InputSql) { $process.StandardInput.WriteLine($InputSql) }
        $process.StandardInput.Close()
        if (-not $process.WaitForExit(65000)) {
            throw 'PostgreSQL client timed out. Inspect state before any retry.'
        }
        $lines = $stdout.GetAwaiter().GetResult().TrimEnd() -split '\r?\n'
        $lines | ForEach-Object { Write-Host $_ }
        $diagnostics = $stderr.GetAwaiter().GetResult().Trim()
        if ($diagnostics) { Write-Host $diagnostics }
        Write-Host "psql exit $($process.ExitCode) after $($timer.Elapsed.TotalSeconds.ToString('0.00')) s"
        [pscustomobject]@{ Code = $process.ExitCode; Lines = $lines }
    } finally {
        if (-not $process.HasExited) {
            $process.Kill()
            [void]$process.WaitForExit(5000)
        }
        $process.Dispose()
    }
}

function Confirm-RewardsResult {
    param($Result, [string]$FinalLine, [string]$Stage, [string]$Marker)

    if ($Result.Code -ne 0 -or ($Marker -and $Result.Lines -notcontains $Marker) -or $Result.Lines[-1] -ne $FinalLine) {
        throw "FAIL: $Stage. Inspect state before any retry."
    }
    Write-Host "PASS: $Stage"
}

$readOnlyGate = "BEGIN READ ONLY; SET LOCAL lock_timeout = '1s'; SET LOCAL statement_timeout = '8s'; SET LOCAL idle_in_transaction_session_timeout = '10s'; SET LOCAL transaction_timeout = '12s';"

function Get-R06State([string]$Installed) {
    Invoke-RewardsPsql -Arguments @('-v', "r06_installed=$Installed", '-c', $readOnlyGate, '-f', $catalog, '-c', 'ROLLBACK;')
}

$password = Read-Host 'Buy-U Website database password' -AsSecureString
try {
    $before = Get-R06State 'false'
    Confirm-RewardsResult $before 'ROLLBACK' 'R04/R05 prerequisite fingerprints and absent R06' 'R06_ABSENT_PASS'

    try {
        $rehearsal = Invoke-RewardsPsql -Arguments @('-f', '-') -InputSql $rehearsalSql
        Confirm-RewardsResult $rehearsal 'ROLLBACK' 'Quiet-window check, R06 DDL rehearsal, catalog check and rollback' 'R06_INSTALLED_PASS'
    } finally {
        $fresh = Get-R06State 'false'
        Confirm-RewardsResult $fresh 'ROLLBACK' 'Fresh-session cleanup and unchanged R04/R05 prerequisites' 'R06_ABSENT_PASS'
    }

    try {
        $install = Invoke-RewardsPsql -Arguments @('-v', 'r06_installed=false', '-c', $readOnlyGate, '-f', $catalog,
            '-c', 'ROLLBACK;', '-f', '-') -InputSql $atomicInstallSql
        Confirm-RewardsResult $install 'COMMIT' 'Fresh preflight, quiet-window check, in-tx catalog check, and atomic R06 commit' 'R06_IN_TX_CATALOG_PASS'
    } catch {
        Write-Host 'Installation did not return a verified COMMIT. Inspecting both possible states read-only.'
        $absent = Get-R06State 'false'
        if ($absent.Code -eq 0 -and $absent.Lines -contains 'R06_ABSENT_PASS') {
            Confirm-RewardsResult $absent 'ROLLBACK' 'No R06 remnants after failed installation' 'R06_ABSENT_PASS'
        } else {
            $installed = Get-R06State 'true'
            Confirm-RewardsResult $installed 'ROLLBACK' 'R06 exists after uncertain COMMIT' 'R06_INSTALLED_PASS'
        }
        throw
    }

    $post = Get-R06State 'true'
    Confirm-RewardsResult $post 'ROLLBACK' 'Fresh-session R06 fingerprints, grants, constraints, and all global controls disabled' 'R06_INSTALLED_PASS'
    Write-Output 'R06_SANDBOX_OPS_COMPLETE'
} finally {
    $password.Dispose()
}
