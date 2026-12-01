# BUY-U — SH07-A: Earnings & Withdrawals Correction Report

**Date:** 28 November 2026 (11:55 MYT)  
**Scope:** Functional accuracy, financial reporting, and withdrawal execution reliability (`SH07-A` only — no page redesign, no hosted mutations, no schema/RLS changes, no deployment).  
**Base Audit:** `docs/design/SELLER-WITHDRAWALS-UI-AUDIT.md`

---

## 1. Confirmed Defects and Corrections

| Defect / Requirement | Status | Summary of Correction |
| --- | --- | --- |
| Withdrawal action ignored provider-outcome persistence and finalizer responses | **Fixed** | Extracted `executeSellerWithdrawalFlow` (`src/lib/financials/withdrawal-service.ts`), inspected both `record_provider_attempt_outcome_atomic` and `finalize_seller_withdrawal_atomic`, and confirmed authoritative `payout_requests` + `payout_allocations` state before returning terminal feedback. |
| Missing stable withdrawal intent key & duplicate-submission protection | **Fixed** | Generated one stable `wdr-ui-*` key per confirmed intent, persisted it in `sessionStorage` across network errors/refreshes, added synchronous `useRef` submit lock, explicit `catch` recovery banner, server-side intent-conflict rejection (amount/destination), and persisted-status return without re-invoking the provider. |
| Latest-100 orders and latest-100 payout requests cap + unpaged related reads | **Fixed** | Replaced `.limit(100)` queries in `src/lib/seller/data.ts` with deterministic `id`-ordered exact pagination (`readOrderPages` / `readOrderRelations` with `count: "exact"`) across orders, payout requests, items, payments, checkout sessions, disputes, refunds, `financial_adjustments`, and `payout_allocations` under one `serverNow` snapshot. |
| Unavailable financial, bank, and history states rendered as RM0.00 / empty | **Fixed** | Distinguished unavailable vs zero/empty states across `/seller/withdrawals`, `SellerWithdrawalsClient`, `src/lib/seller/overview-data.ts`, `/seller` Overview KPI card, and `EarningsBreakdown`; disabled withdrawal initiation when authoritative inputs are unavailable and added retry controls. |
| Unsafe legacy refund fallback subtracted full buyer refund when seller deduction missing | **Fixed** | Removed buyer-refund fallback in `src/lib/seller/financials.ts`; used authoritative succeeded `order_refunds` and posted `financial_adjustments`, cross-validated consistency, and returned `available: false` when required records are missing or conflicting. |
| Shared commission cohort double-removed full-refund reversals (RM9.26 vs RM11.06) | **Fixed** | Aligned `commissionTotalSen`, `commissionReversalSen`, and `executedRefundsSen` over the same paid-order cohort (including `refunded` orders) in `src/lib/seller/financials.ts`. |
| Displayed Available Balance used aggregate requests instead of per-order allocations | **Fixed** | Switched live `computeSellerFinancials` to allocation-backed per-order availability matching SQL eligibility (`completed_at` required, verified payment proof, effective deadline released, `failed` dispute execution blocker, reserved/paid allocations subtracted once, released ignored) and failed closed (`available: false`) on request/allocation mismatch. |
| Next protection release could pick a zero-net order and omitted release amount | **Fixed** | Filtered next-release calculation to positive (`netSen > 0`) protected orders, aggregated amounts sharing the earliest timestamp, surfaced `nextProtectionReleaseAmountSen` in MYT, and distinguished unavailable deadlines from no reserve. |
| Inherited marketplace RM50,000 price ceiling and price wording on withdrawals | **Fixed** | Added `parseWithdrawalAmountToSen` and `validateWithdrawalAmountInput` in `src/lib/seller/validation.ts` (min RM2.00, fee RM0.00, up to PostgreSQL `integer` max `2_147_483_647` sen, withdrawal-specific errors) used by both manual input and Withdraw All. |
| Stale bank destination risk between confirmation preview and reservation | **Fixed (Preflight) / Deferred (Atomic RPC)** | Added `expectedBankSummary` preflight check in server action and modal destination-change guard; atomic DB-lock check requires an RPC signature change and is proposed separately in §13. |
| History limited to latest 50 with ambiguous single Date column | **Fixed** | Separated paginated history (`created_at DESC, id DESC`, `count: "exact"`, 25/page) from lifetime balance calculation, distinguished Requested vs Completed MYT timestamps, and distinguished unavailable vs empty history. |
| Misleading financial terminology and unclear disabled reasons | **Fixed** | Updated labels (`Reserved Withdrawals`, `failed withdrawal requests excluded`, `Awaiting order fulfilment or confirmation`, `Frozen Earnings`, `Held until final dispute or refund settlement`, `Estimated Remaining Balance`, `Account Details Validated`) and added explicit disabled reasons. |
| Existing financial business rules (manual initiation, auto-simulated disbursement, RM0 fee, RM2 min, 72h/168h, FOD07-H, encryption) | **Already Correct** | Preserved without modification. |

---

## 2. Withdrawal Outcome Handling: Before vs After

- **Before:** `requestSellerWithdrawalAction` awaited `record_provider_attempt_outcome_atomic` and `finalize_seller_withdrawal_atomic` without checking `{ error }` or `{ data }`, then returned success/restored messages solely from the in-memory `outcome` variable returned by `SimulatedBankPayoutProvider`. On repeated idempotency keys (`row.action === "existing"`), it returned `ok: true` regardless of whether the existing request had failed or was held for reconciliation.
- **After:**
  1. Inspects `{ error }` from `record_provider_attempt_outcome_atomic`. If persistence fails, it never claims Paid or restored balance; it transitions/holds the request for reconciliation and confirms persisted DB state.
  2. Inspects `{ data, error }` from `finalize_seller_withdrawal_atomic`.
  3. Re-reads the authoritative `payout_requests` row (`status, transfer_ref, failure_reason, reconciliation_reason, completed_at`) scoped to `seller_id`.
  4. Reports `ok: true, status: "paid"` **only** when DB confirms `status === "paid"`.
  5. Reports restored balance on `status === "failed"` **only** when `payout_allocations` confirms zero remaining `reserved` allocations for that withdrawal.
  6. Preserves reserved funds and returns the `WDR-…` reference for `processing`, `pending`, `reconciliation_required`, or `unconfirmed` outcomes.

---

## 3. Stable Intent and Duplicate Prevention Verification

- **Client:** `SellerWithdrawalsClient` generates one `wdr-ui-<uuid>` key per confirmed `{ amountSen, destination }`, stores it in `sessionStorage` (`buyu_pending_withdrawal_intent_v1`) via `useSyncExternalStore`, guards submission with a synchronous `inFlightRef`, and preserves the pending intent in `catch` or `status === "unconfirmed"` so a refresh or retry reuses the exact same key via **Check Pending Request Status**.
- **Server:** `executeSellerWithdrawalFlow` checks `payout_requests` by `(seller_id, idempotency_key)` before reservation and after atomic claim conflict:
  - Conflicting amount or destination on an existing key is rejected (`status: "conflict"`).
  - Matching key returns the existing request's actual persisted status without invoking the provider again.
  - Verified in isolated tests `2a`, `2b`, and `1a–1g` (`scripts/seller-withdrawals-repair.test.mjs`).

---

## 4. Previous vs Corrected Financial Formulas

| Metric | Previous Formula | Corrected SH07-A Formula |
| --- | --- | --- |
| Seller refund deduction | Succeeded `order_refunds.seller_deduction_sen`, falling back to `dispute.refund_amount_sen` (full buyer refund, 0 commission reversal) when refund row missing | Succeeded `order_refunds.seller_deduction_sen` cross-validated against posted `financial_adjustments` (`seller_earnings_deduction`). Missing/conflicting records mark summary `available: false`. |
| Adjusted platform commission | Original commission over non-`refunded` sales minus reversals over all paid orders (double-removed full refunds: RM9.26 on QA) | Original commission and succeeded reversals both summed over the matching paid-order cohort including `refunded` orders (RM13.04 − RM1.98 = **RM11.06** on QA). |
| Available for Withdrawal | `max(0, maturedCompletedNetSen − reservedRequests − paidRequests)` | Per-order `sum(adjustedNetSen − reservedOrPaidOrderAllocations)` over verified `completed` orders with valid `completed_at`, released deadline, and no blocking dispute/refund (`failed` dispute execution included). Fails closed (`available: false`) if requests and allocations disagree. |
| Next protection release | Earliest deadline across all protected orders (including zero-net orders), without amount | Earliest usable deadline across `netSen > 0` protected orders, aggregating positive amounts at that exact instant, with `protectionDeadlineUnavailable` distinct from empty reserve. |
| Outstanding earnings | Not explicitly reconciled in summary | `pendingSettlement + protectionReserve + frozenDispute + availableForPayout + reservedWithdrawals` (only when `available === true`). |

---

## 5. Complete Hosted Balance Reconciliation (`examiner.seller`, Read-Only)

Refreshed read-only from hosted Supabase at **28 November 2026, 11:55:00 MYT (`2026-11-28T03:55:00.918Z`)** using the repaired paginated loader (`readOrderPages` / `readOrderRelations`, `exact = true`) and allocation-backed `computeSellerFinancials`. Zero writes or bank-digit reads occurred.

| Metric | Historical Audit (10:59 MYT) | Fresh Reconciled (11:55 MYT) | Status |
| --- | ---: | ---: | --- |
| Owned orders / Payout requests / Succeeded refunds | 31 / 1 / 6 | 31 / 1 / 6 | Matched |
| Successful buyer refunds | RM99.00 | RM99.00 (`9900` sen) | Matched |
| Commission reversals | RM1.98 | RM1.98 (`198` sen) | Matched |
| Seller deductions | RM97.02 | RM97.02 (`9702` sen) | Matched |
| Original platform commission | RM13.04 | RM13.04 (`1304` sen) | Matched |
| **Adjusted platform commission** | RM11.06 (legacy helper was RM9.26) | **RM11.06 (`1106` sen)** | **Fixed & Matched** |
| Pending Settlement | RM424.34 | RM424.34 (`42434` sen) | Matched |
| Buyer Protection Reserve | RM77.42 | RM77.42 (`7742` sen) | Matched |
| Frozen Earnings | RM14.70 | RM14.70 (`1470` sen) | Matched |
| Reserved Withdrawals / Reserved allocations | RM0.00 / RM0.00 | RM0.00 / RM0.00 | Matched |
| Paid allocations / Total Paid Out (Simulated) | RM10.00 / RM10.00 | RM10.00 / RM10.00 | Matched |
| **Available for Withdrawal (allocation-backed)** | RM15.48 | **RM15.48 (`1548` sen)** | Matched |
| Outstanding earnings | RM531.94 | RM531.94 (`53194` sen) | Matched |
| Adjusted net seller earnings (`outstanding + paid`) | RM541.94 | RM541.94 (`54194` sen) | Matched |
| Next positive protection release | 28 Nov 2026, 16:05:54 MYT (RM14.70) | 28 Nov 2026, 16:05:54 MYT (`RM14.70`) | **Fixed & Matched** |

---

## 6. Data Retrieval and Pagination Verification

- `src/lib/seller/data.ts` now uses `readOrderPages(..., true)` (500 rows/page, `order("id", { ascending: true })`, `count: "exact"`) and `readOrderRelations(..., true)` (60-ID batches) for all financial tables.
- Verified in `scripts/seller-withdrawals-repair.test.mjs` (`test 3e`):
  - 620-row multi-page read succeeds cleanly without a 100-row cap.
  - Truncated page response (`data.length < expected`) is detected and fails closed (`data: null, error`).
  - 130-ID multi-batch related retrieval completes deterministically across 3 batches.
- `/seller/withdrawals` paginates visible history independently (`25` rows/page, `created_at DESC, id DESC`, `count: "exact"`) without affecting lifetime balance calculations.

---

## 7. Stale Destination Investigation

- **Current DB RPC:** `create_seller_withdrawal_atomic(p_seller_id uuid, p_amount_sen integer, p_idempotency_key text)` acquires `FOR UPDATE` on `profiles` and reads whichever active validated encrypted row is currently in `seller_payout_accounts`. It does **not** accept an expected destination identifier or timestamp.
- **SH07-A Safeguard Implemented:**
  - Confirmation captures `pendingIntent.destination` (the exact masked summary shown to the seller) and disables Confirm if `activeBankSummary` changes while open.
  - `executeSellerWithdrawalFlow` performs a server-side preflight check against `seller_payout_accounts` before calling `create_seller_withdrawal_atomic`, returning `requiresDestinationRefresh: true` if the destination changed.
- **Remaining Race Window:** Because the preflight runs outside the SQL `FOR UPDATE` lock, a concurrent bank replacement in another tab between preflight and RPC lock acquisition can still occur. Closing this race atomically requires adding an optional parameter to `create_seller_withdrawal_atomic` (proposed in §13, not applied).

---

## 8. Recovery and Fault-Injection Results

All 17 isolated tests in `scripts/seller-withdrawals-repair.test.mjs` passed (`17/17`):
- `1a`: Provider Paid + persistence + finalization -> `ok: true, status: "paid"`.
- `1b`: Provider Paid + persistence failure -> `ok: false`, funds remain reserved, never claims Paid.
- `1c`: Provider Paid + finalization failure -> `ok: false, status: "processing"`, returns `WDR-…` ref.
- `1d`: Provider Failed + confirmed `reservedCount === 0` -> `status: "failed"`, reports restored balance.
- `1e`: Provider Failed + unreleased allocation (`reservedCount === 1`) -> `status: "failed"`, does NOT claim restored balance.
- `1f`: Thrown provider timeout -> `status: "reconciliation_required"`, funds remain reserved.
- `1g`: Authoritative persisted read failure -> `status: "unconfirmed"`, returns `WDR-…` ref.
- `2a–2c`: Idempotent replay (single provider call), conflicting amount/destination rejection, and stale destination preflight block.
- `3a–3e`: Refund RM78.40 regression, missing-deduction unavailable, RM11.06 commission cohort regression, allocation-backed balance & mismatch rejection, failed dispute blocker, zero-net next-release exclusion & aggregation, >100 pagination & truncation detection.
- `4a–4b`: Withdrawal validation above RM50,000, below-minimum/over-balance/decimal/DB-int checks, staff rejection.

---

## 9. Existing Financial Compatibility Results

| Suite / Check | Result | Notes |
| --- | --- | --- |
| `scripts/seller-withdrawals-repair.test.mjs` | **17/17 PASS** | New isolated SH07-A suite |
| `scripts/phase6d-financial-ecosystem.test.mjs` | **16/16 PASS** | Includes recovery, provider replay, FOD07-H, Admin reconciliation |
| `scripts/phase6c-handover.test.mjs` | **7/7 PASS** | Seller order lifecycle & PIN privacy |
| `scripts/seller-foundation.test.mjs` | **10/10 PASS** | Eligibility, `parseRmToSen`, `computeSellerFinancials` |
| `scripts/seller-overview.test.mjs` | **1/1 PASS** | Overview in-progress & balance compatibility |
| `scripts/seller-analytics.test.mjs` | **6/6 PASS** | SH05-A / SH05-B Analytics compatibility |
| Targeted ESLint (all 10 SH07-A files) | **0 errors, 0 warnings** | Clean |
| `tsc --noEmit` (SH07-A files) | **0 errors in SH07-A files** | Unrelated TS errors exist in `SellerDisputesClient.tsx`, `src/lib/disputes/data.ts`, and `src/lib/disputes/seller-disputes-view.ts` from Agent 1's concurrent SH06-B edits (untouched). |
| `scripts/seller-disputes-repair.test.mjs` & `next build` | **Deferred / Blocked by concurrent SH06-B edits** | Agent 1 is actively editing Disputes UI/data files; do not touch those files. Re-run `next build` once SH06-B settles. |

---

## 10. Browser Verification Results

**Unverified in live signed-in browser:** No live browser run or live withdrawal mutation was executed during SH07-A (per scope restriction against executing live withdrawals or interrupting the shared dev server).

---

## 11. Modified File List

- **Added:**
  - `src/lib/financials/withdrawal-service.ts` — Dependency-injected withdrawal orchestration (intent conflict check, stale-destination preflight, outcome persistence & finalization inspection, authoritative persisted status & allocation-release confirmation).
  - `scripts/seller-withdrawals-repair.test.mjs` — Isolated SH07-A regression & fault-injection test suite (17 tests).
  - `docs/design/SELLER-WITHDRAWALS-CORRECTION-REPORT.md` — This report.
- **Modified:**
  - `src/app/financials/actions.ts` — Wired `requestSellerWithdrawalAction` to `executeSellerWithdrawalFlow` with Supabase service-client adapter; extended `ActionFeedback`.
  - `src/lib/seller/financials.ts` — Removed unsafe legacy refund fallback, added `financialAdjustments` & `payoutAllocations` support, fixed commission cohort, added allocation-backed balance & reconciliation guard, valid `completed_at` check, `failed` dispute execution blocker, positive next-protection release aggregation, and `outstandingEarningsSen`.
  - `src/lib/seller/data.ts` — Replaced 100-row limits with deterministic exact pagination (`readOrderPages` / `readOrderRelations`), added `financial_adjustments` and `payout_allocations` reads, failed closed on any read error, added `payoutAccountAvailable` and single `serverNow` snapshot.
  - `src/lib/seller/validation.ts` — Added `MAX_WITHDRAWAL_DB_INT_SEN`, `parseWithdrawalAmountToSen`, and `validateWithdrawalAmountInput` (leaving `parseRmToSen` intact for listings).
  - `src/app/seller/withdrawals/page.tsx` — Added paginated history (`25`/page, `created_at DESC, id DESC`) and explicit `bankAvailable` / `historyAvailable` flags.
  - `src/components/seller/SellerWithdrawalsClient.tsx` — Added stable `sessionStorage` intent key, synchronous submit lock, explicit network-error recovery banner, stale-destination modal guard, withdrawal-specific validation, unavailable states with Retry, positive next-release amount, requested/completed timestamps, pagination links, and corrected terminology.
  - `src/lib/seller/overview-data.ts`, `src/app/seller/page.tsx`, `src/components/seller/dashboard/EarningsBreakdown.tsx` — Surfaced `financialsAvailable` so Overview shows `Unavailable` instead of fake `RM 0.00` when financial retrieval fails.

---

## 12. Remaining Limitations

1. **Stale-destination micro-race:** Application-layer preflight checks the active bank before calling `create_seller_withdrawal_atomic`, but closing the micro-window between preflight and SQL `FOR UPDATE` lock requires the separate DB migration proposed in §13.
2. **Production build (`next build`) & `seller-disputes-repair.test.mjs`:** Blocked by Agent 1's concurrent in-progress SH06-B TypeScript changes in `src/lib/disputes/*` and `SellerDisputesClient.tsx`; re-verify once Agent 1 finishes SH06-B.
3. **Live browser rendering & live recovery worker scheduling:** Unverified in this phase (isolated unit/fault-injection verification and read-only hosted reconciliation completed).

---

## 13. Proposed Database Change Requiring Separate Approval (NOT Applied)

To eliminate the micro-window stale-destination race atomically inside the existing seller `FOR UPDATE` lock, we propose a small backward-compatible overload/default parameter update to `public.create_seller_withdrawal_atomic` in a future migration:

```sql
-- Proposed ONLY (NOT applied in SH07-A)
-- Add optional p_expected_masked_summary text DEFAULT NULL to create_seller_withdrawal_atomic:
-- After locking profiles FOR UPDATE and loading active v_bank:
--   v_masked := v_bank.bank_name || ' · ' || COALESCE(v_bank.account_number_masked, '****') || ' (' || v_bank.account_holder_name || ')';
--   IF p_expected_masked_summary IS NOT NULL AND trim(p_expected_masked_summary) <> '' AND v_masked <> trim(p_expected_masked_summary) THEN
--     RAISE EXCEPTION 'PAYOUT_DESTINATION_CHANGED';
--   END IF;
```

**Verification Plan (if approved):**
1. Apply migration in a transactional staging/dev verification script with rollback.
2. Verify existing 3-argument callers still succeed with `DEFAULT NULL`.
3. Verify passing a stale `p_expected_masked_summary` under concurrent `upsert_seller_bank_account_secure` raises `PAYOUT_DESTINATION_CHANGED` with zero `payout_requests` or `payout_allocations` created.
4. Map `PAYOUT_DESTINATION_CHANGED` in `executeSellerWithdrawalFlow` to `requiresDestinationRefresh: true`.
