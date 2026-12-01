# Consolidated Functional Acceptance Checklist — Phase I-B, I-C & I-D

**Scope:** Account Management, University Identity, Personalisation, Notification Centre, Realtime Toasts, Reporting, and Blocking  
**Usage:** Run against a live authenticated UMS Student account, a UMS Staff account, and a signed-out Guest session. Mark each item `[x]` when manually verified.

---

## A. Guest & Role Isolation (Phase I-B / I-C / I-D)
- [ ] **Guest `/account`:** Shows clean sign-in / create-account card; no personal profile data, no debug/environment internals.
- [ ] **Guest `/notifications`:** Shows `Sign in required` state with `/login?next=/notifications`; no notification records exposed.
- [ ] **Guest avatar privacy:** `GET /api/member-avatar/<memberId>` returns `404` when signed out; public reviews do not expose personal avatar URLs to guests.
- [ ] **Staff account `/account`:** Displays `UMS Staff` role under `University Identity`, omits student one-time Matric Number form, and allows editing Personal Profile, Security, Interests, and Blocked Members.
- [ ] **Student account `/account`:** Displays `UMS Student` role; shows one-time Matric Number entry only when `matric_number` is unset, and locks it read-only once saved.

## B. My Account — Personal Profile & Avatar (Phase I-B / I-C / I-D)
- [ ] **Sidebar & mobile nav:** Desktop switches cleanly between all 5 sections (`Personal Profile`, `University Identity`, `Security`, `My Interests`, `Blocked Members`); mobile stacks navigation above content with `0px` horizontal overflow.
- [ ] **Profile edit & validation:** Updating Display Name (2–60 chars), Faculty, Bio (≤400 chars), and Phone persists across refresh; invalid display name (<2 chars) is rejected with clear feedback; `Discard` resets unsaved edits.
- [ ] **Avatar upload & crop:** Uploading a JPG/PNG/WebP (≤5 MB) opens the circular crop/adjust dialog (`Fill Frame` / `Fit Image`, drag, zoom, reset); applying saves a `320×320` WebP and updates header + account avatar.
- [ ] **Avatar replace & re-adjust:** Clicking `Crop` re-opens the adjust dialog on the saved avatar; `Replace Photo` replaces it and cleans up the previous file.
- [ ] **Avatar remove:** Clicking `Remove` shows inline confirmation; confirming removes the avatar and falls back to initials.
- [ ] **Invalid avatar rejection:** Oversized (>5 MB) or unsupported file type is blocked client-side with clear error copy.

## C. My Account — University Identity & Security (Phase I-B / I-C / I-D)
- [ ] **Read-only credentials:** University Email, Registered Full Name, University Role, and Account Status are clearly marked read-only and cannot be edited.
- [ ] **One-time Matric Number (Student):** Entering a valid matric (4–20 alphanumeric/hyphen) saves once and switches to read-only `(locked)` display; subsequent writes are rejected by the backend.
- [ ] **Password visibility & validation:** Show/Hide toggles work via mouse and keyboard (`aria-pressed`); new password <8 chars or mismatched confirmation is rejected.
- [ ] **Current-password reauthentication:** Entering an incorrect current password returns a clear error without changing the password.
- [ ] **Successful password update:** Entering valid current + new + confirmed password updates credentials, resets the form, and allows signing in with the new password; `/forgot-password` recovery link works.

## D. My Account — Interests & Recommendations (Phase I-C / I-D)
- [ ] **Selectable taxonomy tiles:** Displays active `product` and `service` categories with clear selected/unselected states.
- [ ] **Optional persistence:** Saving `0` or multiple categories persists across page reload and shows clear confirmation.
- [ ] **Recommendation reflection:** Home `Recommended for You` reflects saved interests alongside favourites and recent views while keeping Free Items separate.

## E. Notification Centre (`/notifications`) (Phase I-B / I-D)
- [ ] **Recipient isolation:** Only notifications addressed to the signed-in user are returned and counted.
- [ ] **Filters & counts:** `All` and `Unread (N)` reflect accurate server unread counts; client type pills (`All Types`, `Orders & Refunds`, `Disputes`, `Messages`) filter cleanly.
- [ ] **Visual scanning:** Contextual Lucide icons, MYT timestamps, MYT date group headers, subtle unread tint + dot, and crisp dividers render cleanly on desktop and mobile.
- [ ] **Mark single read & Mark All Read:** Tick (`✓`) marks one notification read; `Mark All Read` clears all unread notifications and hides `0` badges across navbar and Seller Hub.
- [ ] **View confirmed-read navigation:** Clicking `View` waits for confirmed server read before navigating to the authorized destination; stale/deleted targets stay in `/notifications` with an inline alert.
- [ ] **Pagination:** Multi-page inboxes paginate via `Older notifications →` and `← Newest notifications` without duplicates on tied timestamps.
- [ ] **States:** Empty (`All caught up` / `No matching notifications`), loading skeleton, error, and unavailable (`Retry`) states display cleanly.

## F. Notification Toasts & Navbar Unread Sync (Phase I-B / I-D)
- [ ] **Realtime toast arrival:** Triggering a new notification for the signed-in user displays a single compact toast with contextual category icon, title, message, `View`, and `X` dismiss.
- [ ] **Dismiss leaves unread:** Clicking `X` or letting the toast auto-dissolve does **not** mark the notification read or decrement unread badges.
- [ ] **Toast click / `View`:** Clicking the toast content or `View` confirms read on the server, syncs badges, and navigates to the destination; failed read shows an inline alert and allows retry.
- [ ] **Cross-tab & Seller Hub sync:** Reading notifications in Tab A updates unread counts in Tab B and across both public `SiteHeader` and `SellerDashboardHeader`; zero badges are hidden; counts >99 display `99+`.

## G. Unified Report Dialog (Phase I-B / I-D)
- [ ] **Consistent UI across all 3 targets:** Opening Report on a **Listing** (`/listings/[slug]`), **Seller Storefront** (`/store/[sellerId]`), and **Free Items post** (`/free-items`) opens the same `ReportDialog` with accurate target badge and label.
- [ ] **Validation & char counter:** `Submit Report` stays disabled until explanation has ≥10 non-whitespace characters (up to 1,500); live counter updates accurately.
- [ ] **Submission & reference code:** Valid submission shows the in-dialog confirmation screen with the actual report reference code (`RPT-...`) and privacy note.
- [ ] **Duplicate report handling:** Reporting the same target again shows `"You already have an open report for this item."` without creating a duplicate record.
- [ ] **Self-report prevention:** Sellers cannot report their own listings, storefront, or Free Items posts.

## H. Consistent Block & Unblock Confirmation Dialogs (Phase I-B / I-D)
- [ ] **Block confirmation on Storefront:** Clicking `Block Seller` opens `MemberBlockDialog` explaining that blocking restricts ordinary messaging, offers, and new transactions, does not cancel existing orders, and preserves eligible paid-order communication.
- [ ] **Unblock confirmation on Storefront & My Account:** Clicking `Unblock Member` (Storefront) or `Unblock` (My Account → Blocked Members) opens the confirmation dialog before calling `toggleMemberBlockAction`.
- [ ] **Blocked Members list display:** Blocked member appears under `My Account → Blocked Members` with permitted display name and avatar (or initials fallback), and disappears after unblocking.
- [ ] **Reciprocal enforcement & paid-order exception:** Blocked pair cannot start ordinary chats, send offers, or place new orders, while existing paid orders and their order-linked conversations remain accessible.
