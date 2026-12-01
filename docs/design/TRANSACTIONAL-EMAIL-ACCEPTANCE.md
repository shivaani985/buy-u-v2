# Buy-U transactional email acceptance

Delivery is mocked. No domain, Resend account, API key, or paid subscription is required for these checks. The repository contains no live transport or scheduled email worker.

## Implementation

Supabase Auth already handles confirmation. Buy-U uses separate authoritative RPCs for unified checkout and legacy payments. Withdrawal execution and recovery share the paid finalization path. The existing in-app notifications and scheduled reconciliation jobs remain independent of the email outbox.

- The welcome event requires a first confirmed university email, an existing student or staff profile, and a non-admin account.
- Payment capture uses `public.is_order_payment_verified`. A unified receipt additionally requires checkout `paid_at`, `verified_at`, a nonblank transaction reference, and verified child orders for the same buyer. Legacy capture requires a verified paid payment with a nonblank transaction reference. The supported gateway path is ToyyibPay Sandbox. Other URL/provider combinations produce a recoverable error for review.
- A finalized paid withdrawal queues one receipt, including when recovery finalizes it. The receipt uses the persisted amount and destination snapshot, displays the existing zero fee, and shows only the last four account digits. Simulated transfers carry explicit test wording.
- Deferred triggers distinguish queued, excluded and retryable events. Exclusions such as administrator welcomes create no failure record. An eligible event that inserts no row is recorded as `ENQUEUE_NOT_READY`. Exceptions record the SQL state. Recovery rechecks the same event and reuses the existing email keys. A failed journal write surfaces in PostgreSQL warnings.
- Owner-approved activation enables capture. Worker readiness gates delivery and recovery claims. During a worker outage, eligible events continue entering the queue with the existing retention limit.
- The worker claims up to ten messages with `FOR UPDATE SKIP LOCKED` and five-minute leases. Stale acknowledgements are rejected. Capture recovery and delivery each have bounded backoff, five attempts and a 23-hour limit. Sent and terminal delivery rows clear recipient and payload and retain the dedupe key.
- Hosted inspection confirmed a separate `bank_snapshot.account_number_last4` field. Only exactly four digits from that field may enter the payload. Encrypted numbers, holder names and masked strings are excluded.

## Local checks

```powershell
node --test scripts/transactional-email.test.mjs scripts/transactional-email-sql.test.mjs
$env:BUYU_WRITE_EMAIL_PREVIEWS = '1'
node --test scripts/transactional-email.test.mjs
```

The [isolated verifier](../sql/transactional-email.verify.sql) targets an empty PostgreSQL database. The [hosted-schema verifier](../sql/transactional-email.hosted.verify.sql) uses the current schema and authoritative RPCs with synthetic fixtures. Both embed the exact migration body inside one rollback-only transaction. They were prepared for owner execution and have not been run for this revision.

Run the hosted-schema verifier as one SQL Editor batch before installing the migration. It sets short lock and statement timeouts. Schedule a quiet window because DDL can briefly block writes. Review any schema drift or newly installed outbound hooks before running. It uses direct fixture writes to exercise the installed Auth database triggers, gateway callback RPCs with synthetic data, and simulated payout RPCs. It never invokes the Auth API, a gateway, a mail sender, or a global reconciliation job. If the batch errors in an interactive transaction, run `ROLLBACK` before retrying.

The verifiers cover downtime capture, readiness restoration, administrator exclusion, and recovery after an eligible insert yields no row. They also check repeated and stale claims in one SQL session. Validate simultaneous claims using two sessions in a disposable environment before live release. Full application traversal, real Auth token issuance/verification, and inbox acceptance are separate.

The focused Node tests cover exact SQL body parity and overlapping mocked workers. Both rollback-only SQL verifiers await owner execution.

| Email | Manual preview check |
| --- | --- |
| [01 Welcome](transactional-email-previews/01-welcome.html) | Confirm the logo and mascot, readable HTML greeting, and student copy. Check the staff welcome copy in the focused test. |
| [02 Buyer purchase](transactional-email-previews/02-buyer-purchase.html) | Check both seller groups, variants, the pre-order collection window, service guidance, the single RM 1.00 FPX fee, and RM 36.00 total. |
| [03 Seller order](transactional-email-previews/03-seller-order.html) | Check one seller's order, buyer display name, net earnings, and pending release status. |
| [04 Seller withdrawal](transactional-email-previews/04-seller-withdrawal.html) | Check the simulation notice, zero fee, masked account number, and reference. |

The previews use synthetic data and a reserved example hostname. The existing app routes are `/`, `/orders`, `/seller/orders/[orderId]`, and `/seller/withdrawals`. Verify sign-in redirects and order ownership in a disposable app environment.

## Future release

1. Review the verifier and migration, back up before any approved hosted rollout, and apply `transactional-email.sql` in one batch. It is atomic and starts disarmed. Staging is mock-only.
2. Before arming live capture, obtain owner approval, verify a sending domain, check the server-only transport and scheduler, and prove the worker can claim and acknowledge a test message. Configure `RESEND_API_KEY`, `BUYU_EMAIL_FROM`, `NEXT_PUBLIC_SITE_URL` and `SUPABASE_SERVICE_ROLE_KEY` only for a future approved live release. Use the persisted key for provider idempotency and a provider timeout shorter than the worker lease. Check Gmail, Outlook, mobile and authenticated CTAs.
3. After readiness is verified and the owner approves activation, a privileged operator sets `enabled_at = clock_timestamp()` and `ready_until = clock_timestamp() + interval '5 minutes'` on the singleton `buyu_email.activation` row. Renew only `ready_until` while healthy. Its expiry pauses claims, and fresh eligible events continue to queue. Restore readiness without changing `enabled_at` to resume within the retention window.
4. Monitor queue age, terminal capture SQL states, terminal delivery counts and double-write warnings. Investigate broken provenance before any retry. Keep terminal metadata and dedupe keys while the release is active. To scrub expired payloads while delivery is paused, clear `ready_until` and call the claim RPC as a privileged operator. It runs delivery cleanup and returns no jobs.
5. To roll back, disarm capture by nulling both activation timestamps, stop scheduled workers, and let in-flight sends and acknowledgements finish. If preserving history, export status and event keys only. Then run `transactional-email.rollback.sql`. Supabase Auth templates and financial workflows are independent.
