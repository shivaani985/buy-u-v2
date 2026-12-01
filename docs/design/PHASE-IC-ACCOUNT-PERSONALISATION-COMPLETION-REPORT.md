# Buy-U — Phase I-C Account & Personalisation

## Implemented locally

- Verified students and staff can add, position, replace and remove personal photos. The storefront crop dialog supplies a circular 1:1 preview. The account action validates and normalizes images using the installed Sharp package. It updates the signed-in member’s profile before deleting the previous owned object. A failed or ambiguous write preserves the referenced photo.
- Personal photos appear in Account, public and Seller Hub navigation, messaging and identified reviews for signed-in members. Guests see initials on identified reviews. Anonymous review projections and cards keep their generic presentation. Storefront logos retain their existing public behaviour.
- Account password change validates the fields and verifies the current password with Supabase for the same authenticated user before updating it. Show/hide controls have labels, and the existing recovery flow stays available.
- Account offers multi-select marketplace interests. The existing interest table remains private. Atomic save supports a cleared selection and validates active categories.
- Home displays up to 12 recommended cards using fixed category weights of 4 for interest, 3 for eligible favourites and 2 for eligible views in 30 days. Browse and favourite checks reuse the existing catalogue. The section follows the two discovery banners and precedes More Campus Finds. The approved Home layout and DESIGN.md were retained.
- [FYP recommendation mechanism and evaluation](../FYP-RECOMMENDATION-MECHANISM.md).

## Database and rollout

- [Standalone migration](../sql/phase-ic-account-personalisation.sql) prepares a private avatar bucket, an explicit storage restriction for direct access, and the two authenticated interest/ranking RPCs. Avatar delivery goes through an authenticated route and validated owner path. The app uses its existing server-only service credential for storage. Interest and rank functions use the caller’s identity.
- [Rollback-only verifier](../sql/phase-ic-account-personalisation.verify.sql) embeds the migration and prepares synthetic checks for private interests, anonymous permissions, category weighting, repeated signals, old views, cold start, stock, publication, own listings and reciprocal blocking.
- [Rollback SQL](../sql/phase-ic-account-personalisation.rollback.sql) removes the I-C functions and retains the private bucket, deny policy, uploaded photos and saved preferences. Reapplication accepts the existing bucket only when its configuration still matches.
- No hosted migration or deployment was performed. No compatible isolated PostgreSQL runtime was available in this workspace. SQL runtime, Auth settings compatibility and combined browser acceptance remain pending.

## Focused verification and acceptance

- TypeScript and all 31 focused checks passed. The tests cover avatar ownership and guest access, anonymous review privacy, malformed image rejection, safe photo replacement, password re-verification and Home placement. Existing focused review, storefront, Home and badge checks cover shared behaviour. Migration/verifier body parity passed with raw, LF and CRLF line endings. Whitespace checks passed.
- During combined I-B/I-C/I-D acceptance, verify student and staff photo replacement and removal across signed-in screens, signed-out and anonymous review display, an incorrect and a valid current password with recovery still working, interest save/clear and isolation, and recommendation updates after interest/favourite/view changes. Check recommendation filters and sparse-inventory fallback with controlled listings.

## Files changed

| Area | Files |
| --- | --- |
| Account and avatars | src/app/account/page.tsx, src/app/account/personalisation-actions.ts, src/app/api/member-avatar/[memberId]/route.ts, src/components/account/PersonalSettings.tsx, src/components/shared/MemberAvatar.tsx, src/lib/member-avatar.ts |
| Crop, navigation and messaging | src/lib/storefront/image-crop.ts, src/components/storefront/StorefrontImageAdjustDialog.tsx, src/components/layout/SiteHeader.tsx, src/components/seller/dashboard/SellerDashboardHeader.tsx, src/lib/messages/data.ts, src/components/messages/MessagesClient.tsx |
| Reviews | src/lib/reviews/presentation.ts, src/lib/reviews/seller-reviews.ts, src/components/reviews/ReviewCard.tsx, src/components/seller/SellerReviewsClient.tsx |
| Home and signals | src/app/page.tsx, src/components/home/HomeListingSection.tsx, src/lib/home.ts, src/lib/catalog.ts, src/app/listings/actions.ts, src/app/marketplace-actions.ts |
| Tests and documentation | scripts/phase-ic-personalisation.test.mjs, scripts/phase-ib-notifications.test.mjs, docs/FYP-RECOMMENDATION-MECHANISM.md, this report and the three linked SQL files |
