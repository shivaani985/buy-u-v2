param(
    [string]$PoolerHost = 'aws-1-ap-northeast-1.pooler.supabase.com',
    [switch]$CheckOnly,
    [switch]$InstallAfterRehearsal
)

$ErrorActionPreference = 'Stop'
$root = Split-Path -Parent $PSScriptRoot
$reviewedRoot = 'C:\Users\user\.codex\worktrees\pre-rewards-baseline\Buy-U-v2'
$psql = 'C:\Users\user\Downloads\postgresql-17.12-1-windows-x64-binaries\pgsql\bin\psql.exe'
$sql = Join-Path $root 'docs\sql'
$ddlVerifier = Join-Path $sql 'rewards-r02b-points.ddl.verify.sql'
$cleanup = Join-Path $sql 'rewards-r02b-points.ddl.cleanup.sql'
$migration = Join-Path $sql 'rewards-r02b-points.sql'
$postInstall = Join-Path $sql 'rewards-r02b-points.post-install.verify.sql'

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
    'rewards-r02b-points.sql' = '441A8D51E101CE8D7060BDD24BD30E547158B49612F3C8F870B9DE1355A77181'
    'rewards-r02b-points.verify.sql' = '571DFCC6A921AEAB3770328128AB651F6291D04D62812255B83560FFF99D7ABA'
    'rewards-r02b-points.ddl.verify.sql' = 'CF40A388A6E6B7126BC50DD6441A86FA75DE2873457252F5C9CCF09D6366F913'
    'rewards-r02b-points.ddl.cleanup.sql' = '2715FACCD647CD8AB9FF7A1AA0CF3B0066FEDEC87095E156349DE4A1CDBB5DE9'
    'rewards-r02b-points.post-install.verify.sql' = '2A60B6138AAF73EDA3092D83EF358C8094438ABF6D40FC1BA3EC869F5F8C9E38'
}
foreach ($name in $approvedFiles.Keys) {
    if ((Get-FileHash -LiteralPath (Join-Path $sql $name) -Algorithm SHA256).Hash -ne $approvedFiles[$name]) {
        throw "R02B checksum mismatch: $name"
    }
}
$sha = [Security.Cryptography.SHA256]::Create()
try {
    foreach ($name in @('rewards-r02b-points.sql','rewards-r02b-points.verify.sql','rewards-r02b-points.ddl.verify.sql')) {
        $content = [IO.File]::ReadAllText((Join-Path $sql $name)).Replace([string][char]13, '')
        $body = [regex]::Match($content, '(?ms)^-- BEGIN MIGRATION BODY\n(.*?)^-- END MIGRATION BODY$')
        if (-not $body.Success -or [BitConverter]::ToString($sha.ComputeHash([Text.Encoding]::UTF8.GetBytes($body.Groups[1].Value))).Replace('-', '') -ne 'CAAF7DB687BED494739BA4CCD36784371A32035A9B3D3875E0231EEF2C6FF77B') {
            throw "R02B reviewed migration body mismatch: $name"
        }
    }
} finally { $sha.Dispose() }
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
$expected = 'R02B_BASELINE|ebd68ed9328071a7ef225157bef702c3'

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

$password = Read-Host 'Buy-U Website database password' -AsSecureString
try {
    try {
        $rehearsal = Invoke-RewardsPsql -Arguments @('-f', $cleanup, '-f', $ddlVerifier)
        Confirm-RewardsResult $rehearsal 'ROLLBACK' 'DDL rehearsal and rollback' 'R02B_DDL_PASS'
    } finally {
        $fresh = Invoke-RewardsPsql -Arguments @('-f', $cleanup)
        Confirm-RewardsResult $fresh 'ROLLBACK' 'Fresh-session cleanup and unchanged application baseline'
    }
    if (-not $InstallAfterRehearsal) { return }

    try {
        $install = Invoke-RewardsPsql -Arguments @('-f', $cleanup, '-f', '-', '-f', $migration) -InputSql $installGate
        Confirm-RewardsResult $install 'COMMIT' 'Fresh preflight and reviewed migration commit'
    } catch {
        Write-Host 'Installation did not return a verified COMMIT. Checking the hosted state read-only.'
        $state = Invoke-RewardsPsql -Arguments @('-f', $cleanup)
        Confirm-RewardsResult $state 'ROLLBACK' 'Unchanged baseline after failed installation'
        throw
    }
    $post = Invoke-RewardsPsql -Arguments @('-f', $postInstall)
    Confirm-RewardsResult $post 'ROLLBACK' 'Installed functions, unchanged application baseline, and all Rewards controls disabled' 'R02B_POST_INSTALL_PASS'
    $completedAt = [DateTimeOffset]::UtcNow.ToOffset([TimeSpan]::FromHours(8)).ToString('yyyy-MM-dd HH:mm:ss zzz')
    $newline = [Environment]::NewLine
    $note = "Hosted R02B completed $completedAt. DDL rehearsal rolled back, fresh cleanup passed, migration committed and fresh post-install checks passed. All three Rewards controls remain disabled."
    [IO.File]::AppendAllText((Join-Path $sql 'rewards-r02b-points.md'), "$newline$note$newline", [Text.UTF8Encoding]::new($false))
    Write-Host 'R02B_COMPLETE'
} finally {
    $password.Dispose()
}
