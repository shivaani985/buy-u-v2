# R02 Revised — Search-First Homepage & Shared Marketplace Card Refinement Report

**Date:** 2026-11-28  
**Scope:** Homepage (`/`) redesign (**R02 Revised**), scroll-aware public navbar search (`SiteHeader`), 3 bespoke text-free WebP homepage illustrations, batched read-only variant enrichment in `getListings`, and shared `MarketplaceListingCard` rating & availability refinement across Homepage and Marketplace (`/marketplace`).  
**Authorities:** `DESIGN.md`, `R02 Revised` (`docs/design/references/home-search-first-approved.png`), `R01` Marketplace, `@ui-ux-pro-max`, `@emil-design-eng`, Ponytail mode.

---

## 1. Design Registry & Illustration Assets

- Saved approved layout reference: `docs/design/references/home-search-first-approved.png`
- Registered **R02 Revised — Search-first Campus Marketplace** in `DESIGN.md` (superseding the previous R02 homepage layout, which is preserved for historical documentation).
- Generated and optimized 3 text-free WebP brand illustrations:
  - `public/images/home/hero-campus.webp` (`1920×520`) — soft lavender campus landscape, lower-left greenery, lower-right campus building & clock tower, open light center.
  - `public/images/home/campus-services.webp` (`1000×320`) — soft lavender right-aligned 3D purple briefcase, open laptop, books, and stationery cup.
  - `public/images/home/free-items.webp` (`1000×360`) — soft mint-teal right-aligned 3D open donation box with recycling symbol, books, and potted plant.

---

## 2. Modified & Added Files

| File | Summary |
| --- | --- |
| `DESIGN.md` | Registered **R02 Revised — Search-first Campus Marketplace** while preserving the historical R02 entry. |
| `src/types/marketplace.ts` | Added optional read-only `hasPriceRange` and `foodSchedule.closedAt` / `packagedAcknowledged` fields to `Listing`. |
| `src/lib/catalog.ts` | Added `food_event_closed_at` & `packaged_food_acknowledged` to `listings` read and a single batched read-only `listing_variants` lookup for variant-enabled listings (`From RM X.XX` range + accurate combined active variant stock). Preserved existing `loadListingRatingAndSoldMap` batch retrieval. |
| `src/lib/marketplace/card-display.ts` | Pure helpers `resolveCardRatingDisplay` (Priority 1 listing rating, Priority 2 `· Shop` fallback, Priority 3 omit) and `resolveCardAvailabilityDisplay` (omits repetitive `In stock` pill; handles `Sold out`, `Pre-order`, `Pre-order closed`, `Service`, `Free`). |
| `src/components/marketplace/MarketplaceListingCard.tsx` | Applied consistent hierarchy across Homepage and Marketplace: restored compact gold-star ratings (`★ 4.8 (12)` and `★ 4.7 (3) · Shop`) with accessible `aria-label`, simplified availability pill only when needed, `From RM X.XX` variant ranges, and preserved all favourite/cart/variant/pre-order/service/own-listing/staff restrictions. |
| `src/components/layout/SiteHeader.tsx` | Added lightweight `IntersectionObserver` on `/` (`#home-hero-search`) to hide the full navbar search bar while hero search is visible (with compact focus-hero search button, zero layout shift) and smoothly restore it when scrolling past; Marketplace and all other public routes remain unchanged. |
| `src/components/home/SearchHero.tsx` | Full-width search-first hero (`BUY-U CAMPUS MARKETPLACE`, `What are you looking for today?` with purple + teal underline, white pill search bar routing to `/marketplace?q=...`, `Explore Marketplace`, and role-aware `Start Selling` / staff `Explore Services`). |
| `src/components/home/CategoryGrid.tsx` | Compact 7-card `Explore Categories` grid (`Books & Study Notes`, `Electronics & Gadgets`, `Fashion & Apparel`, `Campus Food & Snacks`, `Hostel & Room Essentials`, `Sports & Hobbies`, and `Other Things` mapped to the existing live `other-goods` category without modifying DB taxonomy). |
| `src/components/home/DiscoveryBanners.tsx` | Equal-width accessible `Campus Services` (`/marketplace?type=service`) and `Free Items` (`/free-items`) illustrated banners placed between `Latest on Campus` and `More Campus Finds`. |
| `src/components/home/HomeListingSection.tsx` | Splits the single Homepage listing dataset cleanly into `Latest on Campus` (first 6 unique listings, 6-col wide desktop) → `DiscoveryBanners` → `More Campus Finds` (remaining non-duplicated listings, omitted if empty) → final `Explore Marketplace` CTA. |
| `src/app/page.tsx` | Wired R02 Revised section hierarchy; removed `EditorialHero` and `Featured Student Business` panel. |
| `scripts/card-display.test.mjs` | 8 unit tests covering listing rating, shop fallback, omitted rating, normal availability omission, sold-out, active/expired/closed pre-orders, and services. |

---

## 3. Verification Results

- **Targeted Unit Tests:** `node --test scripts/card-display.test.mjs` → **8/8 PASS (`TEST_EXIT=0`)**.
- **TypeScript:** `node .\node_modules\typescript\bin\tsc --noEmit` → **PASS (`TSC_EXIT=0`)**.
- **Browser Visual & Interaction QA (`http://localhost:3000`, read-only, 0 DB mutations, 0 console errors, 0px horizontal overflow):**
  - **Homepage Desktop (`1536×960`):** Navbar search hidden while hero search is visible, restored cleanly on scroll; hero background loaded (`hero-campus.webp`); 7 categories with `Other Things` → `/marketplace?category=other-goods`; 6 unique cards in `Latest on Campus`; equal-height (`688×188`) `Campus Services` & `Free Items` banners with WebP art; 8 non-duplicated cards in `More Campus Finds`; typing `lamp` + Enter navigated cleanly to `/marketplace?q=lamp`.
  - **Marketplace Desktop (`1536×960`):** R01 layout, filter sidebar, 5 tabs, and header search preserved unchanged; cards display restored ratings and simplified availability.
  - **Observed Rating Examples (Live Data):**
    - Listing-specific: `HAWAS Fragrances` (`★ 5.0 (1)`), `Creative Poster Design` (`★ 4.0 (1)` — verified service review).
    - Shop fallback: `Calculator`, `Pizza`, `Brownies Chocolate`, `Hawas Fragrances` (`From RM 85.00`), `PIXELPOP CROCS`, `Hirono`, `IOT Box` (`★ 4.7 (3) · Shop`).
    - Omitted (no reviews): `Lenovo IdeaPad Slim 3` (`Sold out`), `[QA Sandbox] UMS Study Lamp RM20`.
  - **Homepage Mobile (`390×844`):** Readable hero, functional search, 2-column categories and listing grids, vertically stacked discovery banners, 0px overflow, 0 console errors.

---

## 4. Remaining Limitations

- **Mobile placeholder truncation (`390px`):** On narrow `390px` viewports, the full placeholder `"Search products, food and services..."` clips right after `"services"` without the trailing ellipsis; input functionality is unaffected.
- **Public storefront listing cards:** `/store/[sellerId]` uses its own storefront-specific `ProductCard` rather than `MarketplaceListingCard`, so it was left untouched per Section 12.
- **No live mutations or full production build run:** Cart/favourite write mutations, checkout/payment flows, and full `next build` were intentionally skipped per Ponytail targeted verification scope.
