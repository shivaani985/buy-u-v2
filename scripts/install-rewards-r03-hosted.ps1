param(
    [string]$PoolerHost = 'aws-1-ap-northeast-1.pooler.supabase.com',
    [switch]$CheckOnly
)

$ErrorActionPreference = 'Stop'
$root = Split-Path -Parent $PSScriptRoot
$reviewedRoot = 'C:\Users\user\.codex\worktrees\pre-rewards-baseline\Buy-U-v2'
$psql = 'C:\Users\user\Downloads\postgresql-17.12-1-windows-x64-binaries\pgsql\bin\psql.exe'
$sql = Join-Path $root 'docs\sql'
$ddlVerifier = Join-Path $sql 'rewards-r03-coupons.ddl.verify.sql'
$catalog = Join-Path $sql 'rewards-r03-coupons.hosted.catalog.sql'
$migration = Join-Path $sql 'rewards-r03-coupons.sql'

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
    'rewards-r03-coupons.ddl.verify.sql' = 'FED5EB2BA1555726A49CE639AF256FBD98730FE9DD84FBE2C3F1C52817F12E38'
    'rewards-r03-coupons.hosted.catalog.sql' = '19AD7BD7EB309D68391B5785797A3BC272102B6ED4443214715C3CC712221353'
    'rewards-r03-coupons.rollback.sql' = '7960BA827CB535CB5485A463FE46A7550FD3ABC8E19D27771E1F5B06FDB3AC86'
    'rewards-r03-coupons.sql' = '23073F3FDBDDC9BC7717CAE935128F70AFCD7280FBC39E27784C72A0555F8844'
    'rewards-r03-coupons.verify.sql' = 'E093EDC08B5067C71DB33189FC0FC4E157F07E5AFA98DC8859E23EE93377D78B'
}
foreach ($name in $approvedFiles.Keys) {
    if ((Get-FileHash -LiteralPath (Join-Path $sql $name) -Algorithm SHA256).Hash -ne $approvedFiles[$name]) {
        throw "R03 checksum mismatch: $name"
    }
}
$migrationText = [IO.File]::ReadAllText($migration).Replace([string][char]13, '')
$verifierText = [IO.File]::ReadAllText($ddlVerifier).Replace([string][char]13, '')
$body = [regex]::Match($migrationText, '(?s)SET LOCAL lock_timeout = ''5s'';\n\n(.*?)\nCOMMIT;\s*$')
$rehearsed = [regex]::Match($verifierText, '(?ms)^-- BEGIN MIGRATION BODY\n(.*?)\n^-- END MIGRATION BODY$')
if (-not $body.Success -or -not $rehearsed.Success -or $body.Groups[1].Value.TrimEnd() -cne $rehearsed.Groups[1].Value) {
    throw 'R03 rehearsal does not embed the exact reviewed migration body.'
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
$quiet = [regex]::Match([IO.File]::ReadAllText($ddlVerifier), '(?s)DO \$quiet_window\$.*?\$quiet_window\$;')
if (-not $quiet.Success) { throw 'Reviewed quiet-window check is missing.' }
$installGate = @"
BEGIN READ ONLY;
SET LOCAL statement_timeout = '5s';
$($quiet.Value)
ROLLBACK;
SET statement_timeout = '15s';
SET idle_in_transaction_session_timeout = '10s';
SET transaction_timeout = '30s';
"@
if ($CheckOnly) {
    Write-Output 'PASS: worktree, branch, PostgreSQL 17.12, file hashes and migration body parity.'
    return
}
$conn = "host=$PoolerHost port=5432 dbname=postgres user=postgres.duwwlcpdidrxkixvflag sslmode=require connect_timeout=10"
$flags = @('-X', '-w', '-v', 'ON_ERROR_STOP=1', '-A', '-t', '-d', $conn)
$expected = 'R03_BASELINE|ebd68ed9328071a7ef225157bef702c3'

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
    param($Result, [string]$FinalLine, [string]$Stage, [string]$Marker = $expected)

    if ($Result.Code -ne 0 -or $Result.Lines -notcontains $expected -or
        $Result.Lines -notcontains $Marker -or $Result.Lines[-1] -ne $FinalLine) {
        throw "FAIL: $Stage. Inspect state before any retry."
    }
    Write-Host "PASS: $Stage"
}

$readOnlyGate = "BEGIN READ ONLY; SET LOCAL lock_timeout = '1s'; SET LOCAL statement_timeout = '8s'; SET LOCAL idle_in_transaction_session_timeout = '10s'; SET LOCAL transaction_timeout = '12s';"

function Get-R03State([string]$Installed) {
    Invoke-RewardsPsql -Arguments @('-v', "r03_installed=$Installed", '-c', $readOnlyGate, '-f', $catalog, '-c', 'ROLLBACK;')
}

$password = Read-Host 'Buy-U Website database password' -AsSecureString
try {
    $before = Get-R03State 'false'
    Confirm-RewardsResult $before 'ROLLBACK' 'R02B baseline and absent R03' 'R03_ABSENT_PASS'
    try {
        $rehearsal = Invoke-RewardsPsql -Arguments @('-v', 'r03_installed=true', '-f', $ddlVerifier)
        Confirm-RewardsResult $rehearsal 'ROLLBACK' 'R03 DDL rehearsal, security checks and rollback' 'R03_INSTALLED_PASS'
    } finally {
        $fresh = Get-R03State 'false'
        Confirm-RewardsResult $fresh 'ROLLBACK' 'Fresh-session cleanup and unchanged baseline' 'R03_ABSENT_PASS'
    }

    try {
        $install = Invoke-RewardsPsql -Arguments @('-v', 'r03_installed=false', '-c', $readOnlyGate, '-f', $catalog,
            '-c', 'ROLLBACK;', '-f', '-', '-f', $migration) -InputSql $installGate
        Confirm-RewardsResult $install 'COMMIT' 'Fresh preflight and reviewed migration commit' 'R03_ABSENT_PASS'
    } catch {
        Write-Host 'Installation did not return a verified COMMIT. Inspecting both possible states read-only.'
        $absent = Get-R03State 'false'
        if ($absent.Code -eq 0 -and $absent.Lines -contains 'R03_ABSENT_PASS') {
            Confirm-RewardsResult $absent 'ROLLBACK' 'No R03 remnants after failed installation' 'R03_ABSENT_PASS'
        } else {
            $installed = Get-R03State 'true'
            Confirm-RewardsResult $installed 'ROLLBACK' 'R03 exists after uncertain COMMIT' 'R03_INSTALLED_PASS'
        }
        throw
    }
    $post = Get-R03State 'true'
    Confirm-RewardsResult $post 'ROLLBACK' 'Installed R03, grants, baseline, and all controls disabled' 'R03_INSTALLED_PASS'
    $completedAt = [DateTimeOffset]::UtcNow.ToOffset([TimeSpan]::FromHours(8)).ToString('yyyy-MM-dd HH:mm:ss zzz')
    $newline = [Environment]::NewLine
    $note = "Hosted R03 completed $completedAt. DDL rehearsal rolled back, fresh cleanup passed, exact migration committed, and fresh post-install checks passed with unchanged baseline ebd68ed9328071a7ef225157bef702c3. All three Rewards controls remain disabled."
    [IO.File]::AppendAllText((Join-Path $sql 'rewards-r03-coupons.md'), "$newline$note$newline", [Text.UTF8Encoding]::new($false))
    Write-Host 'R03_COMPLETE'
} finally {
    $password.Dispose()
}
