param(
    [string]$PoolerHost,
    [switch]$CheckOnly
)

$ErrorActionPreference = 'Stop'
$root = Split-Path -Parent $PSScriptRoot
$reviewedRoot = 'C:\Users\user\.codex\worktrees\pre-rewards-baseline\Buy-U-v2'
$psql = 'C:\Users\user\Downloads\postgresql-17.12-1-windows-x64-binaries\pgsql\bin\psql.exe'
$sql = Join-Path $root 'docs\sql'
$migration = Join-Path $sql 'rewards-r02a-foundation.sql'
$postInstall = Join-Path $sql 'rewards-r02a-foundation.post-install.verify.sql'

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
if ((Get-FileHash -LiteralPath $migration -Algorithm SHA256).Hash -ne 'B8182E0E78B29DA6C0F9E0BDB1F635B955D8F947B670DB2A33F6FF4A140F831F' -or
    (Get-FileHash -LiteralPath $postInstall -Algorithm SHA256).Hash -ne '08497FC8E9AF59F51C9E3D57C0F450423A67699C5BC72099C378072923507ACB') {
    throw 'Migration or post-install verification checksum mismatch.'
}
if (-not (Test-Path -LiteralPath $psql -PathType Leaf)) {
    throw 'The reviewed PostgreSQL 17.12 client is unavailable.'
}
$psqlVersion = & $psql --version
if ($LASTEXITCODE -ne 0 -or $psqlVersion -notmatch '^psql \(PostgreSQL\) 17\.12(?:\s|$)') {
    throw 'The reviewed PostgreSQL 17.12 client could not be started.'
}
if ($CheckOnly) {
    Write-Output 'PASS: Git, worktree, branch, SQL checksums and PostgreSQL client verified.'
    return
}
if (-not $PoolerHost) {
    $PoolerHost = (Read-Host 'Buy-U Website Session pooler hostname only').Trim()
}
if ($PoolerHost -notmatch '^[a-z0-9][a-z0-9.-]*\.pooler\.supabase\.com$') {
    throw 'Enter only the Buy-U Website Session pooler hostname from the dashboard.'
}
$conn = "host=$PoolerHost port=5432 dbname=postgres user=postgres.duwwlcpdidrxkixvflag sslmode=require"
$flags = @('-X', '-W', '-v', 'ON_ERROR_STOP=1', '-d', $conn)

# Run after password entry and immediately before the migration, on the same connection.
$preflight = @'
BEGIN READ ONLY;
SET LOCAL statement_timeout = '5s';
DO $gate$
BEGIN
  IF current_user <> 'postgres' OR current_setting('server_version_num')::int <> 170012
    OR to_regnamespace('buyu_rewards') IS NOT NULL
    OR EXISTS (SELECT 1 FROM pg_attribute WHERE attrelid = 'public.profiles'::regclass
      AND attname = 'reward_subject_id' AND NOT attisdropped)
    OR EXISTS (SELECT 1 FROM pg_trigger WHERE tgrelid = 'public.profiles'::regclass
      AND tgname = 'rewards_guard_profile_subject')
    OR EXISTS (SELECT 1 FROM pg_constraint WHERE conrelid = 'public.profiles'::regclass
      AND conname IN ('profiles_reward_subject_id_key', 'profiles_reward_member_subject_key'))
    OR NOT has_table_privilege('authenticated', 'public.profiles', 'SELECT')
    OR NOT has_column_privilege('authenticated', 'public.profiles', 'display_name', 'UPDATE')
    OR EXISTS (
      SELECT 1 FROM (VALUES
        ('is_order_payment_verified', '3b7471ee4722a46f1870d5de1c3709f0'),
        ('confirm_checkout_payment_atomic', 'ce5f0b18f2e7687a27b9415199578af7'),
        ('finalize_order_refund_atomic', 'a1c444a23a6967c48dd5d9eb48dc6f86')
      ) AS expected(name, fingerprint)
      WHERE NOT EXISTS (SELECT 1 FROM pg_proc p
        WHERE p.pronamespace = 'public'::regnamespace AND p.proname = expected.name
          AND md5(pg_get_functiondef(p.oid)) = expected.fingerprint)
    )
  THEN
    RAISE EXCEPTION 'R02A target or schema baseline check failed';
  END IF;

  IF EXISTS (SELECT 1 FROM cron.job_run_details WHERE end_time IS NULL
      AND status IN ('running', 'starting', 'connecting', 'sending'))
    OR EXISTS (SELECT 1 FROM pg_locks WHERE pid IS DISTINCT FROM pg_backend_pid()
      AND relation IN ('public.profiles'::regclass, 'public.checkout_sessions'::regclass,
        'public.orders'::regclass, 'public.payments'::regclass, 'public.admin_audit_logs'::regclass))
    OR EXISTS (SELECT 1 FROM pg_stat_activity WHERE datname = current_database()
      AND pid <> pg_backend_pid() AND state = 'active'
      AND query ~* '(checkout_sessions|confirm_checkout_payment|create_cart_checkout|create_offer_checkout|toyyibpay)')
    OR EXISTS (SELECT 1 FROM public.checkout_sessions WHERE created_at >= now() - interval '5 minutes')
  THEN
    RAISE EXCEPTION 'R02A quiet-window check failed';
  END IF;
END
$gate$;
ROLLBACK;
'@

& $psql @flags -c $preflight -f $migration
if ($LASTEXITCODE -ne 0) {
    throw 'Preflight or installation failed. Use a fresh read-only connection to inspect state before any retry.'
}

& $psql @flags -f $postInstall
if ($LASTEXITCODE -ne 0) {
    throw 'Installation committed but post-install verification did not pass. Keep Rewards off and inspect state.'
}
Write-Output 'PASS: R02A installed and verified. All three Rewards controls remain disabled.'
