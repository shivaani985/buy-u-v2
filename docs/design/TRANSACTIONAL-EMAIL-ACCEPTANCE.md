# Buy-U transactional email acceptance

The focused acceptance tests use a mocked transport. The proposed Gmail delivery path is prepared locally and has not been activated on the hosted project.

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

## Gmail release and activation

For approval with v0.1.0-fyp-sandbox.2. Keep desktop Rewards running with its existing settings. No migration, schedule or capture activation is implied by deploying code.

1. In Vercel Production, set the names below. Enter the App Password you already created directly in Vercel, marked Sensitive. Use a separate random worker bearer of at least 24 characters and mark it Sensitive. Keep the existing public site URL and Supabase service-role configuration.

   | Variable | Value |
   | --- | --- |
   | BUYU_SMTP_USER | buyu.platform@gmail.com |
   | BUYU_SMTP_APP_PASSWORD | Existing Gmail App Password, secret |
   | BUYU_EMAIL_FROM | Buy-U <buyu.platform@gmail.com> |
   | BUYU_EMAIL_WORKER_SECRET | Separate random bearer, secret |

2. In Supabase project duwwlcpdidrxkixvflag, add the following exact redirect URLs. Retain all existing recovery and localhost entries. Coordinate the Confirm signup template change with the application rollout. Edit only its link. This preserves both localhost and production destinations through RedirectTo.

   - https://buy-u-fyp-sandbox.vercel.app/auth/callback?flow=signup
   - http://localhost:3000/auth/callback?flow=signup

   ```html
   {{ .RedirectTo }}&amp;token_hash={{ .TokenHash }}&amp;type=signup
   ```

3. After release approval, deploy both changes together. Verify one new signup with an approved QA inbox. The callback must clear its session, show success on Sign In and require manual sign-in. Check a recovery link through the existing separate flow.
4. After hosted SQL approval, run the existing rollback-only hosted verifier, then apply [the outbox migration](../sql/transactional-email.sql) and [the readiness migration](../sql/transactional-email-delivery.sql). Both leave capture disarmed. A privileged operator then calls the Vercel POST route `/api/internal/email-worker?probe=1` with the bearer from a secure environment. Expected response is `{"ok":true,"smtpReady":true}`. This authenticates to Gmail over TLS without sending an email or accessing the outbox. A normal protected POST while disarmed must report `captureEnabled:false`.
5. After separate schedule approval, enable `pg_net` if needed. Store the worker bearer in Vault under `buyu_fyp_email_worker_secret` using the dashboard. Schedule the job below. Confirm scheduled HTTP results and the disarmed response before arming.

   ```sql
   SELECT cron.schedule(
     'buyu-fyp-email-5m', '*/5 * * * *', $job$
     SELECT net.http_post(
       url := 'https://buy-u-fyp-sandbox.vercel.app/api/internal/email-worker',
       headers := jsonb_build_object(
         'Content-Type', 'application/json',
         'Authorization', 'Bearer ' || decrypted_secret
       ),
       body := '{}'::jsonb,
       timeout_milliseconds := 60000
     )
     FROM vault.decrypted_secrets
     WHERE name = 'buyu_fyp_email_worker_secret'
     LIMIT 1;
     $job$
   );
   ```

6. After owner approval to begin live delivery, set the singleton activation row's `enabled_at` to the current database time and leave `ready_until` null. Each authenticated worker cycle renews readiness for five minutes only after Gmail accepts TLS and credentials. The existing trigger checks events against activation time. There is no backfill. Verify the first approved new event reaches the intended inbox and is acknowledged once. An SMTP probe establishes connectivity, not inbox placement.

   ```sql
   UPDATE buyu_email.activation
   SET enabled_at = clock_timestamp(), ready_until = NULL
   WHERE singleton AND enabled_at IS NULL;
   ```

Gmail can throttle a consumer account around its 500-email daily limit. The existing queue caps each claim at ten, delays retries and expires old payloads. A stable Message-ID aids tracing. SMTP has no provider idempotency key, so a send accepted just before an acknowledgement failure can be retried and delivered twice. Monitor HTTP 207, queue failures and aged leases without logging payloads. Roll back by disarming capture and unscheduling only the email job, allowing active sends to drain before any schema rollback. Auth email delivery is separate.

### Combined release: restore normal Rewards reservation reconciliation

Keep the hosted Rewards cron on points, expiry and health until the release and guarded [selector migration](../sql/rewards-reservation-historical-exclusion.sql) are approved and applied. Confirm the deployed selector excludes only CHK-2612-64226A, CHK-2612-5048E0 and CHK-2612-C6AF69 before order and batch limits, retains service-only access, and matches the reviewed body hash. The migration does not change payment, reservation or financial records.

Then update only the Rewards cron POST body to {"tasks":["points","expiry","health","reservations"],"reservationsLimit":1}. Observe the next normal run and verify no protected checkout was selected. Keep the Gmail scheduler separate. To roll back, restore the restricted Rewards task set first and allow any outstanding HTTP invocation to finish before applying the [guarded selector rollback](../sql/rewards-reservation-historical-exclusion.rollback.sql).
