# Buy-U Rewards R02A database foundation

R02A installs three private tables in `buyu_rewards` and one generated-on-insert subject column on `public.profiles`. The ledger is append-only except for identity detachment after an eligible profile deletion. A valid source award has one initial entry, one exact reversal per entry and one requalification per reversal. Campaigns use stored listing kinds `pre_loved`, `business` and `service`. Food belongs to the business kind in the current schema. Vouchers snapshot typed terms and preserve the checkout link after use.

The private schema, tables and functions grant no API-role or service-role access. RLS supplies a second deny boundary. There are no Rewards RPCs or workers in this phase. Future writers must derive identity from the current account, use the authoritative policy, and receive only the privileges needed for their operation. R02B will enforce the payment-verification cutoff, earning rates, eligibility, ledger idempotency rules and daily caps. Legacy buyer and seller eligibility stays deferred. R03 owns atomic issuance, balance, campaign status, quotas and budgets. R05 owns authoritative sandbox evidence, reservation release, settlement and financial integration.

All three policy switches are off. No activation anchor exists. The first eventual points activation must create the private single-row `buyu_rewards.initial_points_activation` view with a finite cutoff and leave it intact. Later policy updates change the switch or version, preserving that anchor. New discounted reservations require the discount switch and positive sandbox readiness, with per-checkout evidence required in R05 before enablement. Existing reserved vouchers can transition after the new-reservation switch is turned off. The storage layer cannot establish payment or conclusive nonpayment.

## Review and verification

- `rewards-r02a-foundation.sql` installs atomically. Its schema and profile-column additions fail on collisions. Prerequisite types are checked and foreign keys validate the referenced unique keys. It does not replace existing application functions, policies or grants.
- `rewards-r02a-foundation.verify.sql` embeds the exact migration and rollback bodies. Use only a separately authorised disposable Buy-U database, as its schema owner. Stop on the first error. Synthetic accounts stay unconfirmed and no payment, refund or provider RPC is invoked. The verifier checks default-off writes first. It then disables only the gate triggers inside the rollback fixture savepoint to exercise storage constraints and lifecycle transitions without changing policy. Run a separate multi-session test for races.
- `rewards-r02a-foundation.rollback.sql` removes an empty foundation. It refuses removal if an activation anchor or any campaign, ledger entry or voucher exists. Stop writers first. After activity, keep the evidence and use a separate reviewed disable/recovery change. The rollback drops named additions without `CASCADE`.
- From the repository root run `node --test scripts/rewards-r02a-foundation.test.mjs`. Hashes use UTF-8. The whole-file hash uses raw bytes. Body hashes normalize CRLF to LF and exclude marker lines and their boundary newlines.

## Hosted compatibility and operational limits

### Hosted DDL-only approval gate

The owner accepted the verified 91-file pre-Rewards package at `C:/FYP VAANI/Buy-U-backups/Pre-Rewards-Database-20261202-155956` as the backup gate for the DDL-only check. Windows ACLs now restrict the package to the owner's account, SYSTEM and local Administrators. File checksums were unchanged. Encryption at rest is unverified and actual recovery remains untested.

Use `rewards-r02a-foundation.ddl.verify.sql` only after separate execution approval. The target is Buy-U Website (`duwwlcpdidrxkixvflag`). Use the existing PostgreSQL 17 `psql` client with the dashboard's direct connection or the verified **session** pooler connection. Confirm the project endpoint or project-specific pooler username before connecting. Supply the password interactively. Run the complete file on one connection with `-X -W -v ON_ERROR_STOP=1 -f <absolute-sql-path>`. Keep the file's transaction boundaries and omit `--single-transaction`. Do not split the file into separate requests.

Run in a quiet window. Confirm no active checkout traffic, relevant locks or cron runs just before starting. The profile rewrite holds an exclusive lock until rollback. Foreign-key creation can contend with checkout and audit operations. The verifier has one-second lock acquisition, 15-second per-statement, ten-second idle and 30-second total transaction timeouts. It performs catalog assertions without fixture DML. Supabase's RLS event trigger can emit server logs even during a rollback.

Require successful `psql` exit and the final `ROLLBACK` acknowledgement. On error, timeout or disconnect, close the verifier connection and do not retry immediately. Run `rewards-r02a-foundation.ddl.cleanup.sql` on a fresh connection. All five results must be true. Investigate any persistent object or verifier lock before another attempt. The disposable verifier covers runtime behavior separately. The hosted DDL check cannot establish runtime privileges under real sessions, trigger behavior, concurrent writes or recoverability.

The inspected Supabase schema uses UUID profile and checkout keys, a bigint admin audit key, profile self-update RLS and column-level authenticated update permissions. The subject guard also covers privileged profile edits and overwrites supplied subject IDs on insert. Composite foreign keys prevent mismatched identity links. Available and reserved vouchers prevent profile deletion. Terminal vouchers and ledger rows retain their subject when the profile can otherwise be deleted. Existing financial references may independently prevent deletion. Account closure and retention policy must be settled before activation.

Existing expiry and cancellation update checkout rows. The voucher references restrict deletion only for a referenced checkout. The migration leaves payment and refund definitions intact. Before an approved run, recheck the profile and checkout grants, policies, constraints and trigger definitions against the target. Profile UUID backfill uses a volatile default and rewrites the profile table while holding an exclusive lock. Checkout and audit foreign key creation also takes locks. The five-second lock timeout limits lock waits. Use a maintenance window. The verifier is transactional but still takes locks and executes actual Auth triggers. Inspect environment-specific triggers for external effects before any authorised disposable run.

### Hosted DDL verification result

On 2 December 2026 MYT, the owner reported a passing quiet-window preflight and DDL assertions on Buy-U Website (PostgreSQL 17.12). The verifier acknowledged the final rollback and exited 0 after 24.1361874 seconds, including the password prompt. Fresh-session cleanup exited 0, and all five assertions were true. The follow-up Supabase catalog read confirmed no persistent Rewards objects or verifier locks. Seven checked keys and constraints, the profile update grants, four policies, six row triggers, seven event triggers, two cron schedules and 14 function fingerprints matched the prior evidence.

Reviewed SHA-256 values:

- Migration file `b8182e0e78b29da6c0f9e0bdb1f635b955d8f947b670db2a33f6ff4a140f831f`
- Normalized migration body `1000bd6f2333cb790542402d470459cbfeead93d1319b1a0be6910a815216137`
- Rollback file `6a65737942bc68d31d401cf9b726ec3d118db1c338d18449565185b67773ddb7`. Its normalized body matches both copies in the reviewed disposable verifier.

### Permanent installation approval gate

Run only after separate installation approval. Keep Rewards callers disconnected. Recheck the target, all file hashes, the empty Rewards baseline, profile and checkout locks, checkout traffic and cron immediately before a quiet window. The migration's five-second lock timeout limits lock acquisition. The profile rewrite can block reads and writes until commit.

In PowerShell, copy just the Session pooler hostname from the linked Buy-U Dashboard. Use the project-specific username below and enter the password only at the local prompt.

~~~powershell
$psql = 'C:\Users\user\Downloads\postgresql-17.12-1-windows-x64-binaries\pgsql\bin\psql.exe'
$sql = 'C:\Users\user\.codex\worktrees\pre-rewards-baseline\Buy-U-v2\docs\sql'
$pooler = (Read-Host 'Buy-U Website Session pooler hostname only').Trim()
if ($pooler -notmatch '^[a-z0-9][a-z0-9.-]*\.pooler\.supabase\.com$') { throw 'Invalid pooler hostname' }
$conn = "host=$pooler port=5432 dbname=postgres user=postgres.duwwlcpdidrxkixvflag sslmode=require"
$migration = Join-Path $sql 'rewards-r02a-foundation.sql'
if ((Get-FileHash -LiteralPath $migration -Algorithm SHA256).Hash -ne 'b8182e0e78b29da6c0f9e0bdb1f635b955d8f947b670db2a33f6ff4a140f831f') {
    throw 'Reviewed migration hash mismatch'
}
& $psql -X -W -v ON_ERROR_STOP=1 -d $conn -f $migration
if ($LASTEXITCODE -ne 0) { throw 'Installation failed. Reconnect read-only and inspect state before any retry.' }
& $psql -X -W -v ON_ERROR_STOP=1 -d $conn -f (Join-Path $sql 'rewards-r02a-foundation.post-install.verify.sql')
if ($LASTEXITCODE -ne 0) { throw 'Post-install checks failed. Keep Rewards off and investigate.' }
~~~

Require a successful exit and the migration's final `COMMIT`, then a successful fresh-session read-only post-install check. Expect one policy row with version 1, all three switches false, and no cutoff. The post-install check ends in rollback of its own read-only transaction. A failed post-install check does not undo a committed installation. After a disconnect around commit, inspect catalog state before retrying or rolling back.

Use `rewards-r02a-foundation.rollback.sql` only after separate rollback approval and while all three Rewards tables are empty and the activation anchor is absent. Stop callers or writers first if any have since been added. The rollback locks the profile and Rewards tables, refuses any existing Rewards activity, and removes the foundation and profile UUIDs in one transaction without cascade. Recheck absence with `rewards-r02a-foundation.ddl.cleanup.sql` in a fresh session. After Rewards activity or activation, preserve the evidence and use a separately reviewed recovery plan.

DDL verification established hosted schema compatibility and rollback cleanup. Runtime behavior, concurrent operations and backup restoration remain unverified.
