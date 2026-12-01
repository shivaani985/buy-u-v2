# Phase I-D — Account & Notification UI/UX Redesign Completion Report

**Date:** 29 November 2026  
**Design Authority:** `DESIGN.md` (Buy-U Soft Contemporary Commerce v2.0)  
**Scope:** My Account (`/account`), Notification Centre (`/notifications`), Notification Toasts & Navbar Unread Indicators, Unified Report Dialog, and Consistent Block / Unblock Confirmation Dialogs  
**Database / Deployment Impact:** UI/UX only — zero SQL migrations, zero hosted database mutations, zero deployment changes.

---

## 1. Summary of Implemented Changes

### 1.1 My Account (`/account`)
- **Files:** `src/app/account/page.tsx`, `src/app/account/loading.tsx`, `src/components/account/MyAccountWorkspace.tsx` (removed legacy `src/components/account/AccountSettingsClient.tsx` and `src/components/account/PersonalSettings.tsx`).
- **Layout & Navigation:**
  - Replaced legacy brutalist `border-2 border-[#14121A]` cards and Fraunces italic headings with the Soft Contemporary Commerce shell (`#F7F7F9` canvas, white `rounded-[20px]` cards, `border-[#E2E0EB]`, Geist Sans, `#4E2A84` primary purple).
  - Compact `248px` sticky desktop sidebar and accessible stacked mobile navigation with URL hash sync (`#profile`, `#identity`, `#security`, `#interests`, `#blocked`) and zero horizontal overflow.
  - Retains the public navbar, footer, `Sign Out` action, and conditional `Admin Console` link for active administrators.
  - Updated unauthenticated `/account` view to a clean Soft Contemporary Commerce sign-in / registration card (removed legacy developer environment debug info and Phase 3 placeholder copy).
- **Five Focused Sections:**
  1. **Personal Profile:** Circular personal avatar (`MemberAvatar`) with upload, crop (`StorefrontImageAdjustDialog kind="avatar"`), replace, and inline-confirmed remove actions; `Display Name` (required 2–60 chars), `Faculty / School` (max 120), `Bio` (max 400 with live counter), `Phone / WhatsApp` (optional, max 30), `Discard` when dirty, and `Save Changes`.
  2. **University Identity:** Clearly separates read-only verified UMS credentials (`University Email` + verified badge, `Registered Full Name`, `Member Since`, `University Role`, `Account Status`, locked `Matric Number`) from the one-time editable `Matric Number` form shown strictly to eligible active verified students with `matric_number === null`. Preserves student vs. staff role distinctions.
  3. **Security:** `Current Password`, `New Password`, and `Confirm New Password` with accessible visibility toggles (`aria-pressed`), explicit requirements box, `Update Password` action preserving server current-password reauthentication (`changeMemberPassword`), and a direct `/forgot-password` recovery link.
  4. **My Interests:** Responsive selectable category tiles (`grid-cols-1 sm:grid-cols-2 lg:grid-cols-3`) loaded from active `product` and `service` categories, clear selected/unselected visual states, optional selection count, privacy/recommendation copy (interests, favourites, and recent views), `Save Changes`, plus unavailable (`Retry`) and empty states.
  5. **Blocked Members:** Displays permitted member display names and circular avatars (`public_profiles.avatar_url` via `memberAvatarSrc` with initials fallback), private-list explanation clarifying that blocking does not cancel existing orders, `Unblock` action gated by `MemberBlockDialog` confirmation, plus empty and unavailable (`Retry`) states.
- **Preserved Boundaries:** Did not reintroduce notification preference toggles or create a report history page.

### 1.2 Notification Centre (`/notifications`)
- **Files:** `src/app/notifications/page.tsx`, `src/app/notifications/loading.tsx`, `src/components/notifications/NotificationsClient.tsx`.
- **Implemented:**
  - Retained the approved Concept A unified MYT date-grouped inbox card with `All` and `Unread (N)` server-routed filters, client-side category type filter pills (`All Types`, `Orders & Refunds`, `Disputes`, `Messages`), `Mark All Read`, contextual Lucide icons, subtle unread tint and indicator dot, MYT timestamps, keyset cursor pagination (`← Newest notifications` / `Older notifications →`), and explicit guest, empty, error, and unavailable (`Retry`) states.
  - Added `src/app/notifications/loading.tsx` skeleton matching the Concept A inbox layout.

### 1.3 Notification Toasts & Navbar Unread Counters
- **Files:** `src/components/notifications/NotificationToastListener.tsx`, `src/components/layout/SiteHeader.tsx`.
- **Implemented:**
  - Upgraded `NotificationToastListener` with contextual category Lucide icons (`Wallet`, `ShieldAlert`, `Package`, `MessageCircle`, `Star`, fallback `Bell`) and soft semantic icon tints matching `/notifications`.
  - Made toast title/body clickable alongside the `View` button to trigger confirmed read + authorized destination navigation; `X` dismiss button and auto-dissolve strictly leave the notification unread.
  - Preserved single-toast non-stacking behaviour, hover/focus pause, reduced-motion transitions (`cubic-bezier(0.23, 1, 0.32, 1)`), and Realtime + cross-tab synchronization.
  - Aligned unread badge formatting (`99+` cap and consistent purple pill styling) across `SiteHeader` desktop bell, account dropdown, mobile drawer, and `SellerDashboardHeader`, hiding zero counts everywhere.

### 1.4 Unified Report Dialog
- **Files:** `src/components/shared/ReportDialog.tsx`, `src/components/listings/ProductDetailClient.tsx`, `src/components/storefront/PublicStorefrontActions.tsx`, `src/components/free-items/FreeItemsClient.tsx`.
- **Implemented:**
  - Replaced three separate inline report modals with one reusable accessible `ReportDialog` applied consistently across eligible Listings, Sellers, and Free Items posts.
  - Displays target type badge (`Listing`, `Seller`, `Free Item`) and target title/name, existing `REPORT_REASONS` options, standardized required explanation (`10–1,500` chars) with live character counter, privacy note, loading/duplicate/error alerts, and an in-dialog confirmation state displaying the actual report reference code (`result.reference`).
  - Preserves existing authorization, self-report prevention, and private moderation workflow without adding message/review reporting UI or evidence uploads.

### 1.5 Consistent Block & Unblock Confirmation Dialogs
- **Files:** `src/components/shared/MemberBlockDialog.tsx`, `src/components/storefront/PublicStorefrontActions.tsx`, `src/components/account/MyAccountWorkspace.tsx`.
- **Implemented:**
  - Added shared `MemberBlockDialog` (`mode="block" | "unblock"`) wired to both Public Storefront (`Block Seller` / `Unblock Member`) and My Account Blocked Members (`Unblock`).
  - Clearly explains that blocking restricts ordinary messaging, offers, and new transactions, does not cancel existing orders, and keeps necessary communication for eligible existing paid orders available.
  - Preserves reciprocal blocking rules and `toggleMemberBlockAction`.

---

## 2. Verification Matrix

| Check | Status | Details |
|---|---|---|
| Automated unit tests | **PASS (16/16)** | `node --test scripts/phase-ib-notifications.test.mjs scripts/phase-ic-personalisation.test.mjs scripts/notification-review.test.mjs` (`TEST_EXIT=0`). Updated Lucide proxy mocks and icon-button selector in `scripts/notification-review.test.mjs` & `scripts/phase-ib-notifications.test.mjs`. |
| TypeScript check | **PASS** | `node ./node_modules/typescript/bin/tsc --noEmit` (`TSC_EXIT=0`). |
| Production build | **PASS** | `node ./node_modules/next/dist/bin/next build` (`BUILD_EXIT=0`, compiled in 15.6s, 29/29 pages generated). |
| Visual QA — Desktop (`1536×960`) | **PASS** | Verified `/account` (all 5 sections), `/notifications`, unified `ReportDialog` on listing detail, and `MemberBlockDialog` on public storefront — `0` JS console errors, `0px` horizontal overflow. |
| Visual QA — Mobile (`390×844`) | **PASS** | Verified `/account` stacked navigation and `/notifications` responsive inbox — `0` JS console errors, `0px` horizontal overflow. |

### Captured QA Screenshots (Artifact Directory)
- `phase-id-account-desktop-profile.png` — My Account desktop (`Personal Profile`)
- `phase-id-account-desktop-identity.png` — My Account desktop (`University Identity`)
- `phase-id-account-desktop-interests.png` — My Account desktop (`My Interests`)
- `phase-id-account-mobile-390.png` — My Account mobile (`390×844`, stacked nav)
- `phase-id-notifications-desktop.png` — Notification Centre desktop
- `phase-id-notifications-mobile-390.png` — Notification Centre mobile (`390×844`)
- `phase-id-report-dialog-desktop.png` — Unified Report Listing dialog
- `phase-id-block-dialog-desktop.png` — Public Storefront report/block actions

---

## 3. Manually Unverified Functionality (Deferred to Consolidated UAT)

Per Phase I-D boundaries (no live hosted database mutations during redesign QA), the following end-to-end interactive flows are implemented and wired to verified Phase I-B / I-C server actions, and remain to be verified during full manual acceptance testing:
- Live form submissions on `/account` (profile save, avatar upload/crop/replace/remove, one-time matric submission, password change with wrong vs. correct current password, interests save, unblock member).
- Live Realtime toast arrival, toast click-to-read navigation, and cross-tab unread badge sync across two authenticated browser sessions.
- Live report submission (reference code generation + duplicate report rejection) on Listing, Seller Storefront, and Free Items.
- Live block/unblock mutation and reciprocal messaging/offer restriction + existing paid-order chat exception.
- Staff-role and guest-role rendering on `/account` and `/notifications` (student account was used for visual QA).
