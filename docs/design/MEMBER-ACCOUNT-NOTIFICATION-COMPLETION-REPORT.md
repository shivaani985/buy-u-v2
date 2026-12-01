# BUY-U — Phase I-B Account & Notification Completion

## Status

Implemented in the local working tree. The migration, rollback verifier and rollback script are prepared. Hosted database inspection used read-only catalog and function queries. No hosted SQL was applied, no deployment was made, and existing concurrent work was preserved.

## Account, inbox and privacy

- Profile fields load as editable only when the authoritative row is available. A failed block-list load has its own unavailable state and retry. An empty list remains a valid result.
- Profile and one-time matric entry use separate saves. The profile action confirms an owned row was returned before reporting success. Client guards prevent duplicate requests and restore controls after exceptions. Student/staff and protected identity rules remain in force.
- Removed all notification switches and preferences from profile reads and saves. The migration makes stored preference flags inert through the existing SQL wrapper. The legacy column, guard and RPC remain for rollout compatibility.
- All and Unread use recipient-scoped keyset pagination on created_at and ID. The inbox gets the exact unread total separately. Mark All retains its existing owner-scoped SQL operation across every page. The page distinguishes unavailable reads from empty results and renders dates in MYT.
- Inbox and toast share the confirmed-read flow. The toast retains its appearance and dismissal animation. Closing it leaves the notice unread. A failed read retains the toast and announces the error. Unavailable destinations stay in place with feedback. The server resolves saved links after marking read and checks order/checkout ownership, message participation or destination role.
- Public and Seller Hub badges receive the same authoritative count updates. The existing recipient-scoped Realtime subscription refreshes both the counts and an open inbox. Read events, cross-tab signals, reconnection, focus and network recovery also trigger refreshes.
- Blocked member, storefront, services, favourites, chat/offer labels and review projections use public display names or neutral labels. Anonymous review identity stays hidden while reviewed-listing context is preserved. Historical notification text and explicitly saved shop names are retained.
- Report and Block UI follows active-member eligibility. Report RPC accepts a public seller or a real participant relationship, while inaccessible and missing member IDs get the same response. Self-owned targets are excluded. Existing listing/notice visibility and history exceptions, direct message/review participant predicates, block reciprocity and verified-order contact rules are retained. Community reporting stays separate from order disputes.

## Notification coverage

| Event | Before | After and destination |
| --- | --- | --- |
| Verified payment | Historical kind, no active producer confirmed | Buyer gets one payment_confirmed per verified checkout or legacy order. Opens checkout summary or buyer order. |
| New paid order | Historical kind, no active producer confirmed | Each seller gets new_paid_order for their own paid child order. Opens Seller Order Details. |
| Verified fulfilment | Historical kind, no active producer confirmed | Both parties get order_completed on the persisted order transition. The same deferred producer covers PIN, legacy receipt, any supported automatic path and new admin completion. Admin completion uses explicit wording. |
| Normal buyer protection ends | Historical kind, no active producer confirmed | Seller gets funds_released once per eligible order, linked to withdrawals. An extension to the existing expiry schedule checks verified payment, remaining unallocated earnings and absence of financial holds. Cutoff starts at rollout. Dispute settlements retain their existing outcome notices. |
| Verified late payment | Reconciliation state only | Buyer gets payment_under_review with a do-not-pay-again message. Active admins get the reference and Payments tab link. |
| Dispute response | Queue state only | Active admins get one dispute_response for the first recorded response, linked to the dispute. Existing open, review, decision, refund approval and successful execution notices remain in place. |
| Refund/withdrawal exceptions | Dashboard state only for new holds | Active admins get financial_review_required for refund failures/uncertainty and withdrawal reconciliation. A seller gets withdrawal_under_review once for their held request. Existing success/failure outcomes remain in place. |
| Listing, Free Items and review moderation | Audit/state only | Affected seller or author gets hide/restore feedback with a role-appropriate destination. The reviewer remains anonymous to sellers where applicable. Account moderation keeps its existing producer. |
| Community report finalized | Queue status only | Reporter gets a private closure notice with their reference. No admin notes, evidence or reporter identity go to the target. |
| Review submission and seller response | Could be suppressed. Seller link went to Analytics | Both supported events ignore old preferences. New review_received points to Seller Reviews. Existing saved Analytics review links also resolve to Seller Reviews. Review response keeps its buyer orders destination. |
| Chat and bargaining | Chat keyed by message ID. Four offer actions used unkeyed inserts | Chat keeps its producer. Offer, counter, accept and decline keep their producer with event/offer dedupe keys. |
| Self-actions and retired states | Inline or historical | No added notice for ordinary edits, blocks, offers expiring, unpaid checkout cancellation/expiry or retries with inline feedback. No new channels or revived service requests, claims or physical returns. Supabase Auth retains its existing security email flow. |

Order, payout and refund notices do not change payment verification, balances, PINs, timing, eligibility or settlement. The existing recipient/dedupe-key unique index protects repeat transitions. Trigger functions are private to the database. The migration checks the installed chat name fragment before replacing it and preserves existing callable signatures and privileges.

## Migration and acceptance

- [Standalone migration](../sql/phase-ib-account-notifications.sql) establishes database producers, preference handling, report visibility, chat naming and review destination. It extends the known cart expiry job only if the installed job matches the inspected command.
- [Rollback-only verifier](../sql/phase-ib-account-notifications.verify.sql) embeds the exact body. Fixtures cover multi-seller payment and late verification, failed proof, completion transitions, release eligibility, preference flags, old unread data, RLS and private/self-report gates.
- [Rollback SQL](../sql/phase-ib-account-notifications.rollback.sql) restores the inspected definitions and known cron command, and preserves delivered notifications and read history. Coordinate rollback with the app version. The script stops if a manually scheduled release call still references the function.
- Before hosted approval, execute the rollback verifier on an isolated current Buy-U database. Hosted metadata showed the existing cart job is owned by postgres. Verify the revised command executes under that role. If the cart job has changed, configure the release call explicitly with the rollout cutoff and leave the existing expiry work operational.
- Then use isolated accounts to exercise an authoritative callback and replay, both order parties, a denied/failed payment, PIN and legacy completion, a released and a frozen order, moderator decisions, stale notification links, and toast read/dismiss across browser tabs.

## Verification and remaining limits

- TypeScript passed with no emit. All 23 focused Node checks passed. They cover a 105-row inbox including 15 older unread notices, keyset ties, MYT, zero-row profile save, read-before-navigation, failed/stale reads, toast dismissal and retry, simulated badge synchronization on both headers, anonymous reviewed-listing context and exact SQL verifier parity.
- Tracked and new Phase I-B files passed whitespace checks. The prepared SQL uses PostgreSQL deferred row triggers and updates the existing job command without changing its cadence. [PostgreSQL trigger syntax](https://www.postgresql.org/docs/current/sql-createtrigger.html) · [pg_cron job commands](https://github.com/citusdata/pg_cron).
- An expanded Phase 10M check surfaced a Seller Order Details static assertion expecting the old itemAction markup. The current concurrent component still passes orderItemId through a separate control. That file was left untouched.
- This Windows workspace had no PostgreSQL runtime available. The SQL verifier was prepared and parity-checked, but its fixtures were not executed. Hosted delivery, live Realtime/reconnect and browser cross-tab acceptance remain pending. An active hosted automatic completion job was not found. No automatic completion job was added.

## Modified files

| Area | Files |
| --- | --- |
| Account and member actions | src/app/account/page.tsx, src/components/account/AccountSettingsClient.tsx, src/app/marketplace-actions.ts |
| Inbox, toast and badges | src/app/notifications/page.tsx, src/components/notifications/NotificationsClient.tsx, src/components/notifications/NotificationToastListener.tsx, src/components/layout/SiteHeader.tsx, src/components/seller/dashboard/SellerDashboardHeader.tsx, src/lib/notifications.ts, src/lib/notifications-client.ts |
| Public identity and reporting | src/app/store/[sellerId]/page.tsx, src/app/listings/[slug]/page.tsx, src/app/services/page.tsx, src/app/favourites/page.tsx, src/app/seller/actions.ts, src/lib/reviews/presentation.ts, src/lib/reviews/seller-reviews.ts, src/components/storefront/PublicStorefrontActions.tsx, src/components/listings/ProductDetailClient.tsx, src/components/free-items/FreeItemsClient.tsx |
| Bargaining and admin destinations | src/app/messages/offer-actions.ts, src/lib/supabase/service.ts, src/app/admin/page.tsx, src/components/admin/AdminFinancialsClient.tsx |
| SQL, tests and report | docs/sql/phase-ib-account-notifications.sql, docs/sql/phase-ib-account-notifications.verify.sql, docs/sql/phase-ib-account-notifications.rollback.sql, scripts/notification-review.test.mjs, scripts/phase-ib-notifications.test.mjs and this report |
