# SH08 — Seller Bank Account Redesign & Functional Correction Report

Completed the visual redesign of `/seller/bank` (registered as **R10 — Bank Account** in `DESIGN.md`) together with all six targeted functional corrections identified in [SELLER-BANK-ACCOUNT-UI-AUDIT.md](./SELLER-BANK-ACCOUNT-UI-AUDIT.md). All existing encryption, column-level masking, seller eligibility, SQL locking, and SH07-A withdrawal safeguards were preserved unchanged.

## 1. Six Audit Corrections & Verification

| # | Audit Finding | Fix Implemented | Verification |
| --- | --- | --- | --- |
| A | Account retrieval failures looked like "no account registered" | `src/app/seller/bank/page.tsx` explicitly checks `!supabase` and query `error`, passing `accountAvailable={false}` to `SellerBankClient`. Failed reads render an explicit **Unavailable** alert with **Retry** and disable account management actions. | `scripts/seller-bank-account.test.mjs` (`resolveSellerBankViewState` + source check) |
| B | Inactive `deactivated` and `re_registration_required` states were hidden | Added read-only `deactivated_at` to the masked query and built `resolveSellerBankViewState` in `src/lib/financials/bank-view.ts`. Each status (`active`, `none`, `deactivated`, `re_registration_required`, `unavailable`) renders distinct status badges and explanatory copy. | `scripts/seller-bank-account.test.mjs` (all 5 state transitions) |
| C | Unhandled network / server-action rejections | Wrapped `saveSellerBankAccountAction` and `deactivateSellerBankAccountAction` calls in `try / catch / finally` inside `SellerBankClient.tsx`. Thrown errors display clear feedback, preserve form inputs on recoverable failure, and trigger `router.refresh()` to reconcile authoritative state. | `scripts/seller-bank-account.test.mjs` + TypeScript |
| D | Immediate account deactivation without confirmation | Clicking **Deactivate Account** opens the accessible **Deactivate Payout Account?** confirmation dialog (`Cancel` / semantic danger `Deactivate Account`) before calling `deactivateSellerBankAccountAction`. Preserves SQL `ACTIVE_WITHDRAWAL_IN_PROGRESS` rejection feedback. | Live browser QA (`sh08-bank-deactivate-dialog.png`) + unit test |
| E | No synchronous duplicate-submission guard | Added synchronous `inFlightRef` lock alongside React `busy` state for both Save/Replace and Deactivate actions, disabling conflicting controls and dialog dismissal while in flight. | `scripts/seller-bank-account.test.mjs` |
| F | `deactivateSellerBankAccountAction` omitted `/seller` revalidation | Added `revalidatePath("/seller")` in `src/app/financials/actions.ts` alongside `/seller/bank` and `/seller/withdrawals`. | `scripts/seller-bank-account.test.mjs` |

## 2. Visual Redesign Summary (R10)

- Reused the SH01 Seller Hub shell (`Bank Account` active); updated `SellerDashboardHeader.tsx` subtitle to *"Manage your registered payout account for seller withdrawals."* (removing misleading *"verified payout bank account"* wording) and removed duplicate `<h1>` and legacy `<SellerNav />`.
- Implemented the 60/40 two-column layout:
  - **Left (~60%):** Prominent `Registered Payout Account` card (`Account Details Validated` badge, masked details, `Active` status, MYT `Last Updated`, primary purple `Replace Account` button) and compact `Account Management` card (`Deactivate Account` outlined danger button, shown only when active).
  - **Right (~40%):** `Security & Privacy` card (3 concise rows + explicit note that `Account Details Validated` means internal format validation, not bank ownership verification) and `Seller Withdrawals` shortcut (`View Withdrawals` → `/seller/withdrawals`). Removed the standalone FYP Simulation card; retained simulation disclosure inside the Register/Replace confirmation dialog.
- Moved registration/replacement into an accessible on-demand dialog (`Register Payout Account` / `Replace Payout Account`) with focus placement/restoration, `Escape` dismissal when safe, inline `validateBankAccountInput` checks, and automatic clearing of sensitive account number inputs on dismiss or success (no browser storage).

## 3. Verification Results

- **Targeted Tests:** `node --test scripts/seller-bank-account.test.mjs scripts/seller-withdrawals-repair.test.mjs` — **20/20 passed**.
- **TypeScript:** `tsc --noEmit` — **passed (`exit 0`)**.
- **Live Browser QA (`http://localhost:3000/seller/bank`):** Verified `1536×960`, `1280×850`, `768×1024`, and `390×844` with **0 console errors** and **0px horizontal overflow**; verified Replace dialog prefill, mismatched-number inline validation, sensitive field clearing on Cancel, Deactivate confirmation dialog + Cancel, and mobile card stacking order.

## 4. Modified Files

- [DESIGN.md](../../DESIGN.md) (registered **R10 — Bank Account** + updated Section 8.2) & [docs/design/references/seller-bank-account-approved.png](./references/seller-bank-account-approved.png)
- [src/components/seller/dashboard/SellerDashboardHeader.tsx](../../src/components/seller/dashboard/SellerDashboardHeader.tsx)
- [src/app/financials/actions.ts](../../src/app/financials/actions.ts)
- [src/lib/financials/bank-view.ts](../../src/lib/financials/bank-view.ts)
- [src/app/seller/bank/page.tsx](../../src/app/seller/bank/page.tsx) & [src/app/seller/bank/loading.tsx](../../src/app/seller/bank/loading.tsx)
- [src/components/seller/SellerBankClient.tsx](../../src/components/seller/SellerBankClient.tsx)
- [scripts/seller-bank-account.test.mjs](../../scripts/seller-bank-account.test.mjs)

## 5. Remaining Limitations

- Live hosted mutation of `examiner.seller`'s bank account was intentionally avoided; state transitions and validation were verified via unit tests and non-mutating browser dialog checks.
- The SH07-A documented atomic bank-destination race during concurrent withdrawal claim remains a deferred database-level follow-up outside SH08.
- Full production build is deferred until parallel Seller Hub phases are integrated.
