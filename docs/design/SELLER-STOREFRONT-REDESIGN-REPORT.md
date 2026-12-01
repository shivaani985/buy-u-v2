# SH09 — Seller Storefront Editor & Public Storefront Redesign Report

**Date:** 2026-11-28  
**Scope:** `/seller/storefront` (Seller Hub Storefront Editor — **R11-A**) and `/store/[sellerId]` (Buyer-facing Public Storefront — **R11-B**)  
**Authorities:** `DESIGN.md`, `R11-A` (`docs/design/references/seller-storefront-approved.png`), `R11-B` (`docs/design/references/public-storefront-approved.png`), `@ui-ux-pro-max`, `@emil-design-eng`, Ponytail mode.

---

## 1. Design Registry Updates

- Saved approved layout references:
  - `docs/design/references/seller-storefront-approved.png`
  - `docs/design/references/public-storefront-approved.png`
- Registered **R11-A — Seller Hub Storefront Editor** and **R11-B — Buyer-facing Public Storefront** in `DESIGN.md` and updated Section 8.2 (Storefront route row).

---

## 2. Modified & Added Files

| File | Summary |
| --- | --- |
| `src/lib/storefront/image-crop.ts` | Pure Canvas crop/fit geometry (`computeCropPlacement`, `STOREFRONT_IMAGE_PRESETS` for 1:1 `512×512` logo and 4:1 `1600×400` banner, `fill`/`fit`, zoom `1.0–4.0`, clamped pan offsets). |
| `src/components/storefront/StorefrontImageAdjustDialog.tsx` | Reusable browser-side HTML5 Canvas image adjustment modal with pointer drag, keyboard arrows/`+`/`-`/`Escape`, `Fill Frame` / `Fit Image`, zoom slider + buttons, `Reset`, PNG transparency for logos, `validateImageFileMeta` output check, object URL cleanup, and re-adjustment notice for already-saved images. |
| `src/components/storefront/StorefrontIdentityHeader.tsx` | Shared identity header rendered in both Editor live preview (`variant="preview"`) and Public Storefront hero (`variant="public"`). |
| `src/app/seller/storefront/page.tsx` | Redesigned server page feeding real published listings (up to 3, with thumbnails, variant price ranges, and stock/food status) into `StorefrontForm`; removed legacy `SellerNav` and Bori slab `<h1>My Storefront</h1>`. |
| `src/app/seller/storefront/loading.tsx` | Matching 55/45 loading skeleton for `/seller/storefront`. |
| `src/components/seller/StorefrontForm.tsx` | 55/45 Seller Hub editor (`Storefront Identity`, `Brand Appearance` with Logo/Banner upload + Adjust + Remove, `Availability` `role="switch"`, single `Save Storefront` button with synchronous `inFlightRef` lock + unsaved indicator, sticky `Public Storefront Preview`, `View Storefront` link, and concise privacy note). |
| `src/app/store/[sellerId]/page.tsx` | Read-only enriched public storefront query (`image_paths`, `is_food`, `availability_mode`, `packaged_food_acknowledged`, `preorder_close_at`, `pickup_window_start`, `pickup_window_end`, `food_event_closed_at`, `has_variants`, `service_mode`) + batched active `listing_variants` (`quantity`, `reserved_quantity`, `price_sen`), authoritative `foodAvailability`, and `free` exclusion from paid products. |
| `src/app/store/[sellerId]/loading.tsx` | Matching hero + 4-tile + 65/35 loading skeleton for `/store/[sellerId]`. |
| `src/components/storefront/PublicStorefrontClient.tsx` | 4-tile summary strip + interactive `Products`, `Services`, `Free Items`, and `Reviews` tabs (65/35 split on `Products` with compact supporting previews; full-width non-duplicated views on the other tabs; services linked to canonical `/listing/[id]`). |
| `scripts/seller-storefront.test.mjs` | Added unit coverage for `computeCropPlacement` (square/landscape/portrait inputs, `fill` vs `fit`, zoom clamping, pan bounds, `STOREFRONT_IMAGE_PRESETS`). |
| `DESIGN.md` | Registered `R11-A` and `R11-B` and updated Section 8.2. |

---

## 3. Shared & Reusable Components

- **`StorefrontImageAdjustDialog`** (`src/components/storefront/StorefrontImageAdjustDialog.tsx`) — parameterized by `kind: "logo" | "banner"`, backed by pure `computeCropPlacement` (`src/lib/storefront/image-crop.ts`), exporting a validated `File` strictly into the existing `saveStorefrontAction` FormData flow (no DB/storage/RLS changes).
- **`StorefrontIdentityHeader`** (`src/components/storefront/StorefrontIdentityHeader.tsx`) — single source of truth for storefront banner, 1:1 logo/initials fallback, verified student badge, Open/Closed status pill, bio, business info, and meta strip across both Editor live preview and Public Storefront.

---

## 4. Verification Results

- **Targeted Tests:** `node --test scripts/seller-storefront.test.mjs scripts/seller-foundation.test.mjs` → **13/13 PASS (`TEST_EXIT=0`)**.
- **TypeScript:** `node .\node_modules\typescript\bin\tsc --noEmit` → **PASS (`TSC_EXIT=0`)**.
- **Browser Visual & Interaction QA (`http://localhost:3000`, read-only, zero DB mutations):**
  - `/seller/storefront` (`1536×960` & `390×844`): 55/45 desktop layout, stacked mobile layout, live preview updates, unsaved-changes notice, 0 console errors, 0px horizontal overflow.
  - **Logo (`1:1`) & Banner (`4:1`) Adjustment Dialogs:** Uploaded local test image, verified `Fill Frame` / `Fit Image`, zoom slider/percentage, `Reset`, `Apply Changes`, updated `Brand Appearance` + `Public Storefront Preview` without clicking `Save Storefront`.
  - `/store/17d414ce-8349-4dc2-bccd-94d9bd0ebc52` (`1536×960` & `390×844`): Public navbar/footer only (0 Seller Hub sidebar elements), real published product cards (`Lenovo IdeaPad Slim 3` — `RM 20.00`, `Out of Stock`; `[QA Sandbox] UMS Study Lamp RM20` — `RM 20.00`, `3 in stock`) with real Supabase thumbnails and `/listing/[id]` links, 65/35 split on `Products`, non-duplicated tab switching across `Services`, `Free Items`, and `Reviews`, clean 2-column mobile grid, 0 console errors, 0px horizontal overflow.
  - **QA Catch Fixed:** Visual inspection of the initial public storefront screenshot caught two silent column-name mismatches (`closed_at` → `food_event_closed_at` on `listings`, `stock_quantity` → `quantity` on `listing_variants`) and mobile truncation on the `UMSKAL Campus` summary tile; all three were fixed and re-verified (`TSC_EXIT=0` + updated screenshots).

---

## 5. Remaining Limitations & Notes

- **Re-adjusting already-saved images:** Because Buy-U stores only the single saved `logo_path` / `banner_path` (no schema/storage changes), re-opening `Adjust` on an already-saved image crops from the previously saved asset; the dialog displays an explicit notice that previously cropped-out areas cannot be restored without uploading a fresh image.
- **No live save mutation executed during QA:** To avoid mutating hosted QA data, `Save Storefront` persistence was verified via existing unit/action contracts and live local preview rather than writing test images to Supabase Storage.
- **Next milestone:** Stopped here for visual and functional acceptance before **SH10 — Customer Reviews**.
