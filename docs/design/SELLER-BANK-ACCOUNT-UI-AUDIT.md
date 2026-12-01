# BUY-U — SH08 Bank Account Pre-Redesign Audit

Read-only source audit of `/seller/bank`, its client component, server actions, validation/encryption helpers, and SQL security rules. Reuses verified SH07 findings from [SELLER-WITHDRAWALS-UI-AUDIT.md](./SELLER-WITHDRAWALS-UI-AUDIT.md) and [SELLER-WITHDRAWALS-CORRECTION-REPORT.md](./SELLER-WITHDRAWALS-CORRECTION-REPORT.md) without repeating them. No code, `DESIGN.md`, hosted data, or Git state was modified.

---

## 1. Existing Functionality & Conditional Action Matrix

`/seller/bank` (`force-dynamic`) renders inside the SH01 Seller Hub shell and gates access via `evaluateSellerEligibility(session)` (active, email-verified UMS student only; staff and admin-only accounts see `SellerGate`).

### Current UI Surfaces
- **Page header:** Shared SH01 header displays **Bank Account** / *Manage your verified payout bank account securely.* Page body repeats `<h1>Payout Bank Account</h1>` and subtitle *Register a Malaysian bank account for automated seller withdrawals (FYP simulated disbursement).* Includes a legacy `<SellerNav />` call (renders nothing in SH01).
- **Registered Payout Account card (left, 5 cols):** Shows `Account Details Validated` badge, **Bank**, **Account Holder**, **Account Number** (masked `****1234`), **Last Updated** (MYT), privacy/FYP notice, and **Deactivate Account** button when `account?.isActive` is true. Otherwise shows a dashed empty box (*No active payout bank account registered...*).
- **Add / Replace Payout Bank Account form (right, 7 cols, always visible):**
  - **Malaysian Bank** `<select>` (15 supported banks: Maybank, CIMB Bank, Public Bank, RHB Bank, Hong Leong Bank, AmBank, Bank Islam, Bank Rakyat, BSN, Affin Bank, Alliance Bank, UOB Malaysia, OCBC Malaysia, HSBC Malaysia, Standard Chartered Malaysia).
  - **Account Holder Name** (`text`, required, `3–100` chars, regex `^[A-Za-z0-9@/'.,\-\s]+$`).
  - **Bank Account Number (8–18 digits)** & **Confirm Account Number** (`inputMode="numeric"`, `autoComplete="off"`, strips non-digits client-side to max 18 digits, never pre-filled).
  - **FYP simulated-mode confirmation checkbox** (required before save).
  - **Save Bank Account** / **Save & Replace Account** button; clears number fields + checkbox and calls `router.refresh()` on `res.ok`.
  - **Feedback banner:** Single `role="status"` / `role="alert"` message rendered inside the right-hand form card for both Save and Deactivate actions.

### Conditional Action Matrix

| Account / Access State | Current Display | Available Actions | Withdrawal Compatibility |
| --- | --- | --- | --- |
| Signed out, unverified email, inactive, staff, or non-student | `SellerGate` | None (sign in / verify only) | Blocked by seller eligibility |
| No row in `seller_payout_accounts` | Dashed empty state (*No active payout bank account registered*) | **Save Bank Account** | Withdrawals disabled (`NO_ACTIVE_BANK_ACCOUNT`) |
| `is_active = true` & `validation_status = 'validated'` & encrypted `v1:%` | Masked summary + `Account Details Validated` badge | **Save & Replace Account** (always expanded), **Deactivate Account** (immediate, no confirm) | Eligible destination for withdrawals |
| `validation_status = 'deactivated'` (`is_active = false`) | Same generic empty state (hides prior deactivated status, yet pre-fills bank & holder in form) | **Save Bank Account** (re-activates on save) | Blocked until re-registered |
| `validation_status = 're_registration_required'` (legacy plaintext migration) | Same generic empty state (no explanation that legacy re-registration is required) | **Save Bank Account** (re-encrypts & activates) | Blocked by SQL `account_number_encrypted LIKE 'v1:%'` |
| Active withdrawal `pending` / `processing` | Identical to active state (no indicator) | **Replace** succeeds; **Deactivate** rejected by SQL (`ACTIVE_WITHDRAWAL_IN_PROGRESS`) | Historical requests keep immutable `bank_snapshot` |
| Database / query error on `/seller/bank` | **Incorrectly renders empty state** (*No active payout bank account registered*) | Form remains enabled | Withdrawals disabled if bank read fails (fixed in SH07-A) |

---

## 2. Security and Data Privacy Verification

| Check | Classification | Verification Result |
| --- | --- | --- |
| Seller ownership & authorization | **Expected Behaviour** | `SellerBankPage`, `saveSellerBankAccountAction`, and `deactivateSellerBankAccountAction` all enforce `evaluateSellerEligibility(session)` and derive `sellerId` strictly from `getSessionSummary()`. Both SQL RPCs enforce `university_role = 'student'` and `status = 'active'` and are executable only by `service_role`. |
| Server-side encryption at rest | **Expected Behaviour** | `encryptBankAccountNumber` (`src/lib/financials/bank-encryption.ts`) uses AES-256-GCM (`v1:<12B iv>:<tag>:<cipher>`) with `BUYU_BANK_ENCRYPTION_KEY` (failing closed if missing in production payment mode). `upsert_seller_bank_account_secure` rejects non-`v1:%` ciphertext, stores only masked `****1234` in legacy `account_number`, and clears `duitnow_id` to `NULL`. |
| Masked display & column-level lockdown | **Expected Behaviour** | `phase-6d-financial-ecosystem.sql:294-307` revokes all access from `PUBLIC, anon, authenticated` and grants `SELECT` to `authenticated` only on masked/metadata columns (`bank_name`, `account_holder_name`, `account_number_last4`, `account_number_masked`, `validation_status`, `is_active`, `deactivated_at`, `created_at`, `updated_at`). Raw digits and ciphertext are never selected or pre-filled in UI. |
| Serialization & historical preservation | **Expected Behaviour** | `upsert_seller_bank_account_secure`, `deactivate_seller_bank_account_secure`, and `create_seller_withdrawal_atomic` all acquire `FOR UPDATE` on `profiles` first. Existing `payout_requests` keep their immutable `bank_snapshot` and `masked_bank_summary`. |
| Active withdrawal restrictions | **Expected Behaviour / Note** | Deactivation is blocked in SQL when `payout_requests.status IN ('pending', 'processing')`. Replacement is permitted for future withdrawals; `reconciliation_required` requests are outside the deactivation predicate but keep their immutable snapshot. The SH07-A application-layer stale-destination preflight (and deferred atomic RPC check) remains documented as an FYP limitation. |
| Format validation vs bank ownership | **Expected Behaviour** | Validation checks supported bank list, holder name length/characters, 8–18 digits, and confirmation match only. No real bank API, ownership check, or OTP/PIN/TAC collection exists. |

---

## 3. Functional and UI Issues

| Class | Finding | Impact & Evidence |
| --- | --- | --- |
| **Confirmed Defect** | **Bank read errors look identical to "no account registered"** | `src/app/seller/bank/page.tsx:38-65` ignores `error` from `seller_payout_accounts` (and `!supabase`), passing `account={null}` to `SellerBankClient`. A failed read misleads sellers into re-entering bank details or thinking their account was deleted. |
| **Confirmed Defect** | **Deactivated and `re_registration_required` states are hidden** | `SellerBankClient.tsx:115-145` branches only on `account?.isActive`, ignoring `account.validationStatus` (`deactivated` vs `re_registration_required`), while lines `35-40` still pre-fill `bankName` and `holderName` from the inactive record. Sellers are not told why their previous account is inactive. |
| **Confirmed Defect** | **Unhandled network / server-action rejections** | `handleSave` and `handleDeactivate` (`SellerBankClient.tsx:61-95`) use `try ... finally` with no `catch`, so thrown network/server errors silently clear the spinner with zero user feedback. |
| **Confirmed Defect** | **Immediate account deactivation with no confirmation** | Clicking **Deactivate Account** (`SellerBankClient.tsx:154-164`) immediately deactivates the payout account and disables withdrawals without a confirmation step. |
| **Confirmed Defect** | **No synchronous duplicate-submission guard** | Only React `busy` state guards submit/deactivate (`SellerBankClient.tsx:50-96`); rapid double-clicks before re-render can fire duplicate server actions. |
| **Confirmed Defect** | **`deactivateSellerBankAccountAction` omits `/seller` revalidation** | `src/app/financials/actions.ts:121-123` revalidates `/seller/bank` and `/seller/withdrawals` but omits `/seller` (unlike `saveSellerBankAccountAction` at line 87). |
| **Presentation Issue** | **Shared header says "verified payout bank account"** | `SellerDashboardHeader.tsx:84` implies bank/ownership verification, contradicting *Account Details Validated* and *internal format only*. |
| **Presentation Issue** | **Duplicate heading, legacy `SellerNav`, and always-expanded Replace form** | `src/app/seller/bank/page.tsx:69-78` repeats the shell heading and wraps content in a nested `max-w-[1200px]` container. `SellerBankClient.tsx:168` keeps the full Replace form permanently open even when an active account exists, contrary to `DESIGN.md` §8.2 (*Open replacement form on demand*). |
| **Presentation Issue** | **Deactivate feedback renders in the wrong card** | Clicking **Deactivate Account** in the left card displays its status/error message inside the right-hand form card (`SellerBankClient.tsx:280-296`), which is off-screen on mobile. |
| **Presentation Issue** | **No client-side format/match validation before server round-trip & no link to Withdrawals** | Submitting `<8` digits or mismatched confirmation requires a server round-trip; active account card has no direct link to `/seller/withdrawals`. |
| **Unverified** | **Live browser rendering, mobile layout, keyboard/focus accessibility, and live mutations** | Not executed in this read-only audit. |

---

## 4. Redesign Recommendations (SH08-B / SH08-A Alignment)

Follow `DESIGN.md` §8 (Soft Contemporary Workspace, `#F7F7F9` canvas, white rounded `16–20px` cards, `#E2E0EB` borders, `#4E2A84` primary purple, `#008285` teal status accents, single workspace header):

1. **Single header & accurate terminology:** Remove the duplicate `<h1>` and legacy `<SellerNav />` from `/seller/bank`. Update the shared header subtitle (when permitted outside SH07-B) from *"verified payout bank account"* to *"Manage your validated payout bank account for simulated withdrawals."*
2. **Primary Registered Payout Account card:**
   - **Active state:** Show `Account Details Validated` pill, Bank, Account Holder, masked Account Number (`****1234`), Last Updated (MYT), a secondary link to **Go to Withdrawals**, and two clear actions: **Replace Account** (toggles the replacement form on demand per `DESIGN.md` §8.2) and **Deactivate Account** (opens an accessible inline/modal confirmation warning that withdrawals will be disabled until re-registered, and explaining that active `pending`/`processing` withdrawals block deactivation).
   - **Deactivated state:** Explicitly show a `Deactivated` badge (with deactivated/updated timestamp) and a clear **Register New Account** action.
   - **Legacy `re_registration_required` state:** Explicitly show `Re-registration Required` warning explaining that legacy account details were deactivated for encryption hardening and must be re-entered to enable withdrawals.
   - **Empty state (no record):** Clean empty state explaining the RM 2.00 minimum withdrawal and opening the **Add Payout Bank Account** form directly.
   - **Unavailable state (query error):** Distinct error state (*Bank account details are temporarily unavailable*) with a **Retry** button and disabled form/actions — never disguised as "no account registered."
3. **Register / Replace Account form (on-demand when active, open by default when no active account):**
   - Keep the 15 Malaysian banks, Account Holder Name, Account Number (8–18 digits), Confirm Account Number, and FYP simulated-disbursement confirmation checkbox.
   - Add client-side validation using `validateBankAccountInput` before submission, a synchronous `useRef` submit lock, and `catch` error handling.
   - Render feedback adjacent to the triggered action (summary card for Deactivate; form card for Save/Replace).
4. **Compact Security & FYP Simulation Disclosure card:**
   - Clearly state: (a) Buy-U validates input format only (no bank ownership check), (b) Buy-U never asks for banking passwords, ATM PIN, TAC, or OTP, (c) account numbers are encrypted at rest (AES-256-GCM) and masked on all screens, (d) historical withdrawals retain an immutable destination snapshot, and (e) FYP simulated disbursement mode executes no real bank transfers.
5. **Scope guardrails:** Do not add multiple payout accounts, real bank verification, micro-deposits, DuitNow IDs, or OTP/TAC workflows.

---

## 5. Relevant Source References

- Route & server read: [src/app/seller/bank/page.tsx](../../src/app/seller/bank/page.tsx#L22-L82)
- Client UI: [src/components/seller/SellerBankClient.tsx](../../src/components/seller/SellerBankClient.tsx#L33-L318)
- Server actions: [src/app/financials/actions.ts](../../src/app/financials/actions.ts#L33-L124)
- Bank list & validation: [src/lib/financials/bank.ts](../../src/lib/financials/bank.ts#L1-L106)
- Encryption helper: [src/lib/financials/bank-encryption.ts](../../src/lib/financials/bank-encryption.ts#L3-L39)
- Shared header wording: [src/components/seller/dashboard/SellerDashboardHeader.tsx](../../src/components/seller/dashboard/SellerDashboardHeader.tsx#L81-L86)
- SQL table hardening, column grants & secure RPCs: [docs/sql/phase-6d-financial-ecosystem.sql](../../docs/sql/phase-6d-financial-ecosystem.sql#L225-L307), [upsert & deactivate RPCs](../../docs/sql/phase-6d-financial-ecosystem.sql#L1997-L2107)
- Design contract: [DESIGN.md](../../DESIGN.md#L326)
