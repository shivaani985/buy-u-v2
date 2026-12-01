# BUY-U — Seller Hub Reviews, Navigation Counters & Withdrawals Refinement Report

**Date:** 28 November 2026 (15:50 MYT)  
**Scope:**
- **Part A (SH10):** Customer Reviews Redesign (`/seller/reviews`, R12)
- **Part B:** Seller Hub Navigation Counters (`Orders`, `Disputes`, `Reviews` in desktop sidebar & mobile drawer)
- **Part C (SH07-B Revised):** Earnings & Withdrawals Refinement (`/seller/withdrawals`, R09 Revised)

No database schemas, RLS policies, migrations, hosted records, `DESIGN.md`, or unrelated pages were modified.

---

## 1. Registered Design References

- **R12 — Customer Reviews:** `docs/design/references/seller-reviews-approved.png`
- **R09 Revised — Earnings & Withdrawals:** `docs/design/references/seller-withdrawals-revised-approved.png`

---

## 2. Summary of Implemented Changes

### Part A — SH10 Customer Reviews (`/seller/reviews`)
- **Complete Paginated Loader & Privacy Attribution (`src/lib/reviews/seller-reviews.ts`, `src/app/seller/reviews/page.tsx`):**
  - Replaced the previous `.limit(50)` query with deterministic `id`-ordered exact pagination (`readOrderPages` / `readOrderRelations`, `count: "exact"`) across all visible eligible seller reviews (`hidden = false`).
  - Computed overall rating and 5★–1★ distribution from the full eligible review population (never just the current page) and handled zero reviews cleanly (`No ratings yet`).
  - **Anonymous review privacy:** Profiles are never queried for anonymous reviews; client payloads never contain `buyer_id`, email, matric, phone, `order_id`, or `order_code`. Anonymous reviews display `Anonymous Buyer` with a neutral icon while **preserving reviewed-listing attribution** (thumbnail, title, listing type, variation, and safe link when publicly accessible; preserved historical title with `(No longer listed)` for deleted listings).
  - **Multi-item order safety:** When `review.listing_id` is null on a multi-item order, displays `Purchased items in reviewed order` without falsely attributing the review to one item.
- **Redesigned R12 UI (`src/components/seller/SellerReviewsClient.tsx`):**
  - Two adjacent top summary cards: **Overall Seller Rating** (fractional 5-star fill + count) and interactive **Rating Distribution** (5★–1★ horizontal bars).
  - Full-width **Customer Reviews** container with `All Reviews` and `Replied` filter tabs (zero "Awaiting Reply", "Pending Reply", or overdue indicators), star rating filter, 4-way sort (`Newest First`, `Oldest First`, `Highest Rating`, `Lowest Rating`), and 10-per-page pagination applied after filtering/sorting.
  - Compact optional **Reply to Review** button opening an inline reply form (`3–800` chars, public disclosure, synchronous `useRef` duplicate-submit guard, loading/error states); existing replies render in a subtle `#F7F4FC` **Your Reply** card with MYT timestamp and **Edit Reply** (supported by `respond_to_review_atomic`).
  - Added accessible photo lightbox with Escape and focus restoration, plus distinct unavailable (`Retry`), empty, and no-matching-filter states.
  - Updated `respondToReviewAction` (`src/app/marketplace-actions.ts`) to revalidate `/seller/reviews`, `/seller`, `/store/[sellerId]`, and `/listings/[listingId]`.

### Part B — Seller Hub Navigation Counters
- Added `getSellerSidebarCounters` in `src/lib/seller/overview-data.ts`:
  - **Orders:** Preserves existing `getSellerInProgressOrderCount` logic untouched.
  - **Disputes:** Single exact `HEAD` count of seller-owned `order_disputes` with `status IN ('open', 'under_review')` (excludes `resolved`).
  - **Reviews:** Single exact `HEAD` count of visible eligible `reviews` (`hidden = false`, including both replied and unreplied; replying does not decrement the counter).
  - Returns `null` on query failure (never fakes a confirmed zero); badges hide when `count === null || count <= 0`.
- Wired through `src/app/seller/layout.tsx` → `SellerDashboardLayout.tsx` → `SellerSidebar.tsx` (both desktop sidebar and mobile drawer) using the exact existing Orders pill badge styling.

### Part C — SH07-B Revised Earnings & Withdrawals (`/seller/withdrawals`)
- **Exact R09 Revised Hierarchy (`src/components/seller/SellerWithdrawalsClient.tsx`, `src/app/seller/withdrawals/page.tsx`):**
  1. Shared page header (`Earnings & Withdrawals`).
  2. Compact **Available for Withdrawal** (solid `#4E2A84` purple card, balance, min/fee, single `Withdraw Funds` trigger; inline input removed) beside compact **Payout Destination** (bank name, masked account, `Account Details Validated` format status, `Manage Bank Account →` link to `/seller/bank`).
  3. **Earnings Status** (3 equally prominent cards: `Pending Settlement`, `Buyer Protection Reserve`, `Frozen Earnings`).
  4. Compact grouped **Secondary Financial Summary** card (`Reserved Withdrawals`, `Total Paid Out (Simulated)`, `Outstanding Earnings`, `Total Adjusted Seller Earnings`). Standalone `Earnings Breakdown` section removed completely.
  5. Compact horizontal **Next Protection Release** panel (MYT timestamp + positive eligible amount; distinguishes scheduled, none, and unavailable without implying auto-withdrawal).
  6. Full-width **Withdrawal History** table with server-side status filters (`All Requests`, `Processing` covering `pending`/`processing`/`reconciliation_required`, `Paid`, `Failed`) applied to the complete authorized dataset via URL params and 25-per-page pagination.
- **Two-Step Accessible Withdraw Funds Dialog:**
  - Step 1 (`Withdraw Funds`): available balance box, `Withdrawal Amount (RM)` input, `Withdraw All`, minimum RM2.00, masked destination, RM0.00 fee, live estimated remaining balance, simulation disclosure, `Cancel` / `Continue`.
  - Step 2 (`Confirm Simulated Withdrawal`): mandatory final confirmation preserving all SH07-A safeguards (withdrawal-specific validation, stable `sessionStorage` intent key, synchronous submit lock, destination-change preflight, authoritative DB outcome confirmation, and persisted-status replay).

---

## 3. Targeted Verification Results

| Check | Result |
| --- | --- |
| `scripts/seller-reviews-refinement.test.mjs` | **4/4 PASS** (anonymous privacy + reviewed listing, multi-item order attribution, full-cohort stats/filter/sort/10-per-page pagination, no Awaiting Reply / no Earnings Breakdown) |
| `scripts/seller-withdrawals-repair.test.mjs` | **17/17 PASS** (all SH07-A execution reliability, intent, pagination, and financial invariants preserved) |
| `scripts/phase6d-financial-ecosystem.test.mjs` | **16/16 PASS** |
| `scripts/seller-overview.test.mjs` | **1/1 PASS** |
| `tsc --noEmit` (entire repository) | **0 errors** |
| ESLint (all 10 modified/added files) | **0 errors, 0 warnings** |
| Full production build (`next build`) | **Deferred** until concurrent agents finish and integrate (per §23). |

---

## 4. Browser Visual QA Results (Read-Only)

Verified against the running local dev server at `http://localhost:3000` (zero mutations executed):

- **Verified live in browser (active session: `Demo Student Buyer`):**
  - `/seller/reviews` desktop (`1440x900`) and mobile (`390x844`): zero console errors, zero horizontal overflow, clean R12 two-card rating header, `All Reviews` / `Replied` tabs, star/sort selectors, accurate zero-review state (`No ratings yet`), and sidebar counters consistent in both desktop sidebar and mobile drawer (`Orders: 2`, `Disputes` & `Reviews` hidden when `0`).
  - `/seller/withdrawals` desktop (`1440x900`, host-verified screenshot `final_step_12.png`): verified exact R09 Revised hierarchy — compact purple `Available for Withdrawal` (`RM 0.00`, disabled `Withdraw Funds` with `Minimum withdrawal is RM 2.00.`), compact `Payout Destination` (`Maybank`, `****7890`, `Account Details Validated`, `Manage Bank Account`), 3-card `Earnings Status`, 4-metric grouped secondary summary, compact `Next Protection Release`, full-width `Withdrawal History` with `All Requests / Processing / Paid / Failed` filter pills, and zero standalone `Earnings Breakdown` section.
- **Pending seller-account sign-in for remaining screenshots:**
  - The browser session was signed in as `Demo Student Buyer` (0 reviews, RM 0.00 available) rather than `examiner.seller` (3 reviews, 1 active dispute, RM 15.48 available).
  - Once you sign in as `examiner.seller` in the browser pane, I can immediately resume the existing browser session to capture:
    1. `/seller/reviews` populated desktop & mobile with `Orders 7`, `Disputes 1`, `Reviews 3` and the `Anonymous Buyer` review with its `Reviewed listing` panel.
    2. Expanded optional `Reply to Review` inline form (read-only, without submitting).
    3. Opened `Withdraw Funds` dialog (read-only, without submitting).

---

## 5. Modified File List

- **Added:**
  - `docs/design/references/seller-reviews-approved.png`
  - `docs/design/references/seller-withdrawals-revised-approved.png`
  - `src/lib/reviews/seller-reviews.ts`
  - `scripts/seller-reviews-refinement.test.mjs`
  - `docs/design/SELLER-REVIEWS-WITHDRAWALS-REFINEMENT-REPORT.md`
- **Modified:**
  - `src/app/seller/reviews/page.tsx`
  - `src/components/seller/SellerReviewsClient.tsx`
  - `src/app/marketplace-actions.ts` (revalidation paths on `respondToReviewAction`)
  - `src/lib/seller/overview-data.ts` (`getSellerSidebarCounters`)
  - `src/app/seller/layout.tsx`
  - `src/components/seller/dashboard/SellerDashboardLayout.tsx`
  - `src/components/seller/dashboard/SellerSidebar.tsx`
  - `src/app/seller/withdrawals/page.tsx`
  - `src/components/seller/SellerWithdrawalsClient.tsx`

---

## 6. Concurrent File Conflicts & Remaining Limitations

- **Concurrent conflicts:** None. Agent 1's active edits were scoped to Home, Marketplace, and Member Account Settings, with zero overlap on our files.
- **Remaining limitations:**
  1. Populated `examiner.seller` screenshots (anonymous review with listing, inline reply form, and opened `Withdraw Funds` dialog) require signing into `examiner.seller` in the browser pane.
  2. Full `next build` is deferred until both concurrent agents complete integration.
  3. The SH07-A atomic bank-destination RPC safeguard remains deferred as a documented FYP limitation.
