param(
    [string]$PoolerHost = 'aws-1-ap-northeast-1.pooler.supabase.com',
    [switch]$CheckOnly
)

$ErrorActionPreference = 'Stop'
$root = Split-Path -Parent $PSScriptRoot
$reviewedRoot = 'C:\Users\user\.codex\worktrees\pre-rewards-baseline\Buy-U-v2'
$psql = 'C:\Users\user\Downloads\postgresql-17.12-1-windows-x64-binaries\pgsql\bin\psql.exe'
$sql = Join-Path $root 'docs\sql'
$r04Migration = Join-Path $sql 'rewards-r04-read-model.sql'
$r05Migration = Join-Path $sql 'rewards-r05-checkout-financials.sql'
$ddlVerifier = Join-Path $sql 'rewards-r04-r05.ddl.verify.sql'
$catalog = Join-Path $sql 'rewards-r04-r05.hosted.catalog.sql'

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
    throw 'Use the reviewed Buy-U Rewards branch.'
}

$approvedFiles = @{
    'rewards-r04-read-model.sql'                 = '0D9C46E1D7A4D3ECD053CE07DA38BE18C4D79E1404B36EEF9D9069A34C426432'
    'rewards-r05-checkout-financials.sql'        = 'F58C35DAB453ED3D4C2197A543F7FBF11E5A2B292FABE29BBA0225820788C9D7'
    'rewards-r05-checkout-financials.rollback.sql' = '045193937C106B8B6ADB0B6E7471F04DD62A6189A0473DC11915AB4D5DE2C9C8'
    'rewards-r04-r05.hosted.catalog.sql'         = '1176597C6CD77BACEC6F0670371AE66F371831AE1C83693A925A59B4EC245500'
    'rewards-r04-r05.ddl.verify.sql'             = '5733CA71F26722FC282545CE6244B85376CFF1625A3A3E56B8B93468953E4EB3'
}
foreach ($name in $approvedFiles.Keys) {
    if ((Get-FileHash -LiteralPath (Join-Path $sql $name) -Algorithm SHA256).Hash -ne $approvedFiles[$name]) {
        throw "R04/R05 checksum mismatch: $name"
    }
}

$r04Text = [IO.File]::ReadAllText($r04Migration).Replace([string][char]13, '')
$r05Text = [IO.File]::ReadAllText($r05Migration).Replace([string][char]13, '')
$verifierText = [IO.File]::ReadAllText($ddlVerifier).Replace([string][char]13, '')

$r04Body = [regex]::Match($r04Text, '(?s)SET LOCAL lock_timeout = ''5s'';\n\n(.*?)\nCOMMIT;\s*$')
$r05Body = [regex]::Match($r05Text, '(?ms)^-- BEGIN MIGRATION BODY\n(.*?)\n^-- END MIGRATION BODY$')
$rehR04 = [regex]::Match($verifierText, '(?ms)^-- BEGIN R04 MIGRATION BODY\n(.*?)\n^-- END R04 MIGRATION BODY$')
$rehR05 = [regex]::Match($verifierText, '(?ms)^-- BEGIN R05 MIGRATION BODY\n(.*?)\n^-- END R05 MIGRATION BODY$')
if (-not $r04Body.Success -or -not $rehR04.Success -or $r04Body.Groups[1].Value.TrimEnd() -cne $rehR04.Groups[1].Value.TrimEnd()) {
    throw 'R04 rehearsal body mismatch.'
}
if (-not $r05Body.Success -or -not $rehR05.Success -or $r05Body.Groups[1].Value.TrimEnd() -cne $rehR05.Groups[1].Value.TrimEnd()) {
    throw 'R05 rehearsal body mismatch.'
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

$quiet = [regex]::Match($verifierText, '(?s)DO \$quiet_window\$.*?\$quiet_window\$;')
if (-not $quiet.Success) { throw 'Reviewed quiet-window check is missing.' }
$catalogText = [IO.File]::ReadAllText($catalog).Replace([string][char]13, '')
$catalogBlock = [regex]::Match($catalogText, '(?s)DO \$r04_r05_catalog\$.*?\$r04_r05_catalog\$;')
if (-not $catalogBlock.Success) { throw 'Reviewed hosted catalog verification block is missing.' }

# Atomic single-transaction coordinated R04 + R05 installation body with in-transaction catalog verification before COMMIT
$atomicInstallSql = @"
BEGIN READ ONLY;
SET LOCAL statement_timeout = '5s';
$($quiet.Value)
ROLLBACK;
SET statement_timeout = '15s';
SET idle_in_transaction_session_timeout = '10s';
SET transaction_timeout = '30s';
BEGIN;
SET LOCAL lock_timeout = '5s';
$($r04Body.Groups[1].Value.TrimEnd())
$($r05Body.Groups[1].Value.TrimEnd())
SET LOCAL search_path = public, extensions;
SELECT set_config('buyu_verify.r04_r05_installed', 'true', true);
$($catalogBlock.Value)
SELECT 'R04_R05_IN_TX_CATALOG_PASS';
COMMIT;
"@

if ($CheckOnly) {
    Write-Output 'PASS: worktree, branch, PostgreSQL 17.12, pinned SHA-256 hashes, and R04/R05 rehearsal body parity.'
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
    foreach ($name in @('PGHOSTADDR', 'PGSERVICE', 'PGOPTIONS')) {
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

function Get-R04R05State([string]$Installed) {
    Invoke-RewardsPsql -Arguments @('-v', "r04_r05_installed=$Installed", '-c', $readOnlyGate, '-f', $catalog, '-c', 'ROLLBACK;')
}

$password = Read-Host 'Buy-U Website database password' -AsSecureString
try {
    $before = Get-R04R05State 'false'
    Confirm-RewardsResult $before 'ROLLBACK' 'R03 baseline and absent R04/R05' 'R04_R05_ABSENT_PASS'

    try {
        $rehearsal = Invoke-RewardsPsql -Arguments @('-v', 'r04_r05_installed=true', '-f', $ddlVerifier)
        Confirm-RewardsResult $rehearsal 'ROLLBACK' 'Coordinated R04/R05 DDL rehearsal, security checks and rollback' 'R04_R05_INSTALLED_PASS'
    } finally {
        $fresh = Get-R04R05State 'false'
        Confirm-RewardsResult $fresh 'ROLLBACK' 'Fresh-session cleanup and unchanged R03 baseline' 'R04_R05_ABSENT_PASS'
    }

    try {
        $install = Invoke-RewardsPsql -Arguments @('-v', 'r04_r05_installed=false', '-c', $readOnlyGate, '-f', $catalog,
            '-c', 'ROLLBACK;', '-f', '-') -InputSql $atomicInstallSql
        Confirm-RewardsResult $install 'COMMIT' 'Fresh preflight, quiet-window check, in-tx catalog check, and atomic R04/R05 commit' 'R04_R05_IN_TX_CATALOG_PASS'
    } catch {
        Write-Host 'Installation did not return a verified COMMIT. Inspecting both possible states read-only.'
        $absent = Get-R04R05State 'false'
        if ($absent.Code -eq 0 -and $absent.Lines -contains 'R04_R05_ABSENT_PASS') {
            Confirm-RewardsResult $absent 'ROLLBACK' 'No R04/R05 remnants after failed installation' 'R04_R05_ABSENT_PASS'
        } else {
            $installed = Get-R04R05State 'true'
            Confirm-RewardsResult $installed 'ROLLBACK' 'R04/R05 exists after uncertain COMMIT' 'R04_R05_INSTALLED_PASS'
        }
        throw
    }

    $post = Get-R04R05State 'true'
    Confirm-RewardsResult $post 'ROLLBACK' 'Installed R04/R05, grants, financial invariants, and all controls disabled' 'R04_R05_INSTALLED_PASS'

    $completedAt = [DateTimeOffset]::UtcNow.ToOffset([TimeSpan]::FromHours(8)).ToString('yyyy-MM-dd HH:mm:ss zzz')
    $newline = [Environment]::NewLine
    $note = "Hosted coordinated R04/R05 completed $completedAt. DDL rehearsal rolled back, fresh cleanup passed, atomic R04+R05 migration committed, and fresh post-install checks passed. All three Rewards controls remain disabled."
    [IO.File]::AppendAllText((Join-Path $sql 'rewards-r05-checkout-financials.md'), "$newline$note$newline", [Text.UTF8Encoding]::new($false))
    Write-Output 'R04_R05_COMPLETE'
} finally {
    $password.Dispose()
}
