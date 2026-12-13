# 03 — Core Functions & System Modules Explained

## 1. Supabase Architecture (`DATABASE:`)
- **Browser Client** (`src/lib/supabase/client.ts` — `getSupabaseBrowserClient`): Uses public `ANON_KEY` in Client Components; strictly protected by Row-Level Security (RLS).
- **Server Client** (`src/lib/supabase/server.ts` — `createSupabaseServerClient`): Reads HTTP-only session cookies in Server Components & Server Actions; respects RLS.
- **Service-Role Client** (`src/lib/supabase/service.ts` — `getServerServiceClient`): Server-only (`throws` in browser). Used only for pre-authorised backend tasks (ToyyibPay webhooks, notifications, Rewards worker, signed private media).
- **Services Used:** Supabase **Auth** (login/verification), **PostgreSQL 17.12** (tables, RLS, atomic RPCs, triggers), **Storage** (photos, avatars, evidence, attachments), and **Realtime** (chat & notifications).

## 2. Registration, Login & Role Separation (`LOGIC: EMAIL VALIDATION` / `LOGIC: SIGNUP & RECOVERY CALLBACK`)
- **Files:** `LoginForm.tsx`, `RegisterForm.tsx`, `src/app/auth/actions.ts`, `src/app/auth/callback/route.ts`, `src/lib/auth/validation.ts` (`validateUniversityEmail`, `validateStudentRegistration`).
- **Rules:** `@iluv.ums.edu.my` → `student` (can buy & sell; provides faculty & matric number); `@ums.edu.my` → `staff` (can browse & buy; cannot sell). Public email domains are rejected.
- **Email Verification Callback:** Clicking the signup confirmation link hits `/auth/callback?flow=signup`, verifies the token, signs out the temporary session, and redirects to `/login?verified=1` so the user signs in manually.

## 3. Profile, Storefront & Marketplace Search (`LOGIC: DEFAULT IN-STOCK FILTER`)
- **Profile & Storefront:** `MyAccountWorkspace.tsx`, `StorefrontForm.tsx`, `StorefrontIdentityHeader.tsx`, `src/app/store/[sellerId]/page.tsx`. Sellers customize shop name, bio, pickup spot, open/closed status, banner, and logo.
- **Marketplace Search & Default In-Stock Filtering:** `MarketplaceShell.tsx`, `src/lib/marketplace/in-stock.ts` (`resolveMarketplaceInStock`), `src/lib/home.ts` (`isListingAvailableForDiscovery`), `src/lib/catalog.ts` (`getListings`, `getCategories`).
  - "In stock only" defaults to **ON** (0 active filters) on fresh sessions and resets to ON on login/logout or Reset Filters; manual **OFF** is saved per user in the `buyu_in_stock_pref` session cookie (1 active filter) and never exposes `draft` or `archived` listings.
  - Homepage discovery sections filter out sold-out items and closed pre-order food **before** display limits so available items fill slots.

## 4. Listing Creation, Editing, Food & Services
- **Create / Edit:** `SellListingForm.tsx` (`/sell`), `EditListingForm.tsx` (`/sell/[id]`), `src/app/seller/actions.ts`, `VariationsInventoryManager.tsx`. Validates title, price (integer sen), stock/variations, and photo uploads.
- **Packaged Food & Pre-order Food:** `FoodAvailabilityFields.tsx`, `src/lib/food.ts`, `docs/sql/phase-10f-food-listings.sql`. Packaged food requires acknowledgment; Pre-order food enforces cutoff times (`preorder_close_at`) and pickup windows (cannot complete order before pickup window opens).
- **Student Services:** `src/app/services/page.tsx`, `ProductDetailClient.tsx`, `docs/sql/phase-10s-unified-service-checkout.sql`. Services (`kind = 'service'`, minimum RM2.00) flow through unified checkout and delivery/confirmation instead of physical pickup PINs.

## 5. Negotiation, Messaging & Free Items
- **Negotiation (Offers):** `src/lib/messages/offers.ts`, `docs/sql/phase-10-two-way-bargaining.sql`. Eligible pre-loved items support buyer/seller price offers that convert into an order plan upon acceptance.
- **Messaging:** `MessagesClient.tsx` (`/messages`), `src/app/messages/actions.ts`. Real-time threads tied to listing/order context with signed private attachments (`/api/messages/attachment`).
- **Free Items Noticeboard:** `FreeItemsClient.tsx` (`/free-items`), `src/lib/marketplace/free-noticeboard.ts`, `docs/sql/phase-10g-free-items-noticeboard.sql`. Non-commercial resource sharing (first-come, first-served, 3-day active window, availability notification to donor). Completely separate from paid cart/checkout.

## 6. Cart, Unified Checkout, Commission & ToyyibPay Verification
- **Pricing (`LOGIC: PLATFORM COMMISSION`):** `src/lib/orders/pricing.ts` (`calculateOrderFinancials`, `prepareCartOrderPlans`). All math uses **integer sen**: `commissionSen = Math.round(subtotalSen * 0.02)` (2% seller commission), `sellerNetSen = subtotalSen - commissionSen`, plus **one** `TOYYIBPAY_FPX_FEE_SEN = 100` (RM1.00) buyer fee per unified checkout regardless of seller count.
- **Payment Verification (`API: PAYMENT VERIFICATION` / `API: PAYMENT CALLBACK`):**
  - Routes: `/api/payments/toyyibpay/verify` and `/api/payments/toyyibpay/callback` → `src/lib/payments/toyyibpay-server.ts` (`verifyAndReconcileBillPayment`).
  - **Never trusts browser redirect params.** Always queries ToyyibPay Sandbox `getBillTransactions` server-to-server first.
  - **Unified multi-seller checkout** commits atomically via **`confirm_checkout_payment_atomic`** (`LOGIC: UNIFIED CHECKOUT PAYMENT CONFIRM`), marking the session & child orders Paid and locking reserved stock/coupons.
  - **Legacy single-order pathway** uses **`confirm_order_payment_atomic`** (`LOGIC: LEGACY ORDER PAYMENT CONFIRM`).
  - **Payment Retry & Cancellation Safeguard (`LOGIC: PAYMENT RETRY SAFEGUARD`):** If ToyyibPay reports an unresolved pending status (`"2"` or `"4"`), Buy-U intentionally blocks `Pay Now`, `Cancel Order`, and automatic coupon release so a buyer cannot double-pay while a bank transaction might still settle. *(Known sandbox limitation: pressing browser Back from `dev.toyyibpay.com` causes ToyyibPay Sandbox to create a `status="4"` draft row, which triggers this safeguard.)*

## 7. Pickup PIN, Fulfilment, Buyer Protection, Disputes & Refunds
- **Pickup PIN (`LOGIC: PICKUP PIN`):** `BuyerOrderDetails.tsx`, `SellerOrderDetails.tsx`, `src/app/orders/actions.ts` (`revealOrderCompletionPinAction`, `verifySellerPickupPinAction`), `src/lib/orders/lifecycle.ts`. Buyer inspects the item on campus, ticks acknowledgement to reveal their 6-digit PIN, and shares it with the seller to verify and complete handover.
- **Buyer Protection & Disputes:** `src/lib/financials/policy.ts` (`BUYER_PROTECTION_HOURS = 72`), `SellerDisputesClient.tsx`, `AdminDisputesClient.tsx`. Completion starts a 72-hour protection window; buyers can open a dispute with evidence (`/api/disputes/evidence`), freezing seller fund release until admin resolves.
- **Refunds:** `calculateRefundBreakdown` in `src/lib/financials/policy.ts` reverses commission proportionally (`refundAmountSen = commissionReversalSen + sellerDeductionSen`; RM1 FPX fee is excluded under FYP demo refund policy).

## 8. Seller Earnings, Simulated Withdrawals, Reviews & Analytics
- **Earnings & Simulated Withdrawals:** `SellerWithdrawalsClient.tsx` (`/seller/withdrawals`), `SellerBankClient.tsx` (AES-encrypted bank details via `src/lib/financials/bank-encryption.ts`), `src/lib/financials/withdrawal-service.ts`. Minimum withdrawal RM2.00 (`MIN_WITHDRAWAL_SEN = 200`), RM0.00 fee; funds become eligible after the 72h protection window clears.
- **Reviews:** `SellerReviewsClient.tsx`, `src/app/orders/actions.ts`, `/api/reviews/media`. Verified buyers can leave ratings/media on completed orders.
- **Seller & Admin Analytics:** `SellerAnalyticsClient.tsx`, `AdminEntrepreneurshipClient.tsx`, `src/lib/analytics/metrics.ts`, `/api/admin/analytics/export`, `/api/seller/analytics/export`. All metrics are computed deterministically in MYT (`Asia/Kuala_Lumpur`).

## 9. Rewards Module (`buyu_rewards.*`)
- **Authoritative Tables:** `buyu_rewards.reward_point_ledger`, `buyu_rewards.reward_voucher_campaigns`, `buyu_rewards.reward_user_vouchers`.
- **Points Earning Rules (`docs/sql/rewards-r02b-points.sql` — `buyu_rewards.point_rules()` v1):**
  - Email verification: **20 BU Points**
  - Qualifying buyer checkout: **20 BU Points** (daily cap: **5 awards/day**)
  - Qualifying seller order: **25 BU Points** (daily cap: **10 awards/day**)
  - **RM5.00 qualifying threshold** (`minimum_merchandise_sen = 500`) after refunds.
  - **Settlement eligibility:** Awarded only after verified payment, completed order, no open/blocked dispute, not fully refunded, and past the 72h protection/settlement window.
- **Coupon Redemption, Expiry & Reversals (`rewards-r03-coupons.sql`, `rewards-r05-checkout-financials.sql`):**
  - Redeeming a points coupon deducts `-points_cost` (`voucher_redeemed`) from `buyu_rewards.reward_point_ledger` and snapshots immutable terms into `buyu_rewards.reward_user_vouchers`.
  - Expired unused points-redeemed vouchers automatically reverse (`'reversal'`) the spent points back to the ledger.
  - Refunds that drop net merchandise below RM5.00 reverse (`'reversal'`) previously awarded points and recover coupon subsidy proportionally.
  - *(Note: `computeCampaignIssuanceLimit` in `src/lib/rewards.ts` calculates `floor(budgetSen / discountSen)` for new admin campaigns — separate from member points earning.)*

## 10. Personalised Recommendations (`LOGIC: RECOMMENDATIONS`)
- **Files:** `src/app/page.tsx` + `docs/sql/phase-ic-account-personalisation.sql` (`public.get_member_recommendations`, `public.save_member_category_interests`).
- **Weighted Binary Category Signals:**
  - Selected category interest (`public.user_category_interests`): **weight 4**
  - Favourited eligible listing category (`DISTINCT category_id` from `public.favourites`): **weight 3**
  - Eligible listing category viewed in the last 30 days (`DISTINCT category_id` from `public.listing_views`): **weight 2**
- **Eligibility & Ranking:** Filters out viewer's own listings, inactive/non-student sellers, blocked pairs, closed storefronts, expired pre-order food, and out-of-stock items. Ranks by `relevance DESC, recency DESC, id ASC` up to a **maximum of 12 results**. `src/app/page.tsx` excludes `Latest on Campus` IDs first, falling back to `p_exclude: []` on small catalogues.

## 11. Transactional Emails (`buyu_email.outbox`)
- **Files:** `src/lib/email/{gmail,templates,worker}.ts`, `docs/sql/transactional-email.sql`.
- **Outbox Table:** `buyu_email.outbox` (plus `buyu_email.activation` and `buyu_email.capture_failures`).
- **4 Implemented Transactional Emails:** (1) **Welcome** (`welcome`), (2) **Buyer purchase receipt** (`purchase`), (3) **Seller new-order notification** (`seller_order`), (4) **Seller withdrawal receipt** (`withdrawal`).
- **Distinct from Supabase Auth Emails:** Account confirmation & password reset emails are sent by Supabase Auth, NOT `buyu_email.outbox`.
- **Delivery Pipeline:** Database trigger enqueues event into `buyu_email.outbox` → 5-minute hosted scheduler triggers Vercel worker → `renderEmail` builds HTML → Nodemailer sends via Gmail SMTP with attempt/retry backoff. *(Note: SMTP acceptance confirms handoff to Gmail's server, not guaranteed final inbox placement.)*

## 12. AI Features (`API: GEMINI & OPENROUTER FALLBACK`)
Buy-U implements **two** AI features (AI Business Insights was removed):
1. **AI Listing Description Assistant** (`AiListingDescriptionAssistant.tsx` → `POST /api/ai/listing-description`): Generates structured listing copy from seller-provided title/category/details.
2. **Yubi Help Assistant** (`BuyUAssistantWidget.tsx` → `POST /api/ai/help-chat`): Read-only campus marketplace help chatbot grounded in `src/lib/ai/knowledge.ts`.
- **Model & Fallback (`src/lib/ai/gemini.ts`):** Primary Google Gemini (`gemini-3.5-flash-lite`, via `GEMINI_MODEL`), optional OpenRouter fallback (`openai/gpt-5-mini`, via `AI_FALLBACK_ENABLED=true` + `OPENROUTER_API_KEY`) on 429/5xx/network errors, protected by an in-memory rate limiter & in-flight lock.

## 13. Administration & Moderation
- **Files:** `AdminSidebar.tsx`, `AdminDashboardClient.tsx`, `AdminPlatformPortalClient.tsx`, `AdminDisputesClient.tsx`, `AdminEntrepreneurshipClient.tsx`, `src/app/admin/rewards/page.tsx`, `src/lib/admin/route-data.ts`.
- **Access Control:** Every admin route calls `requireActiveAdminSession()` server-side and logs sensitive actions to `admin_audit_logs` (`/admin/audit-logs`).
