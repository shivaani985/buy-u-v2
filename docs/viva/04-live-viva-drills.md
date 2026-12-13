# 04 — Live Viva Practice Drills (Local Only — Never Deploy!)

> [!CAUTION]
> Always practise live edits locally (`npm run dev` on `http://localhost:3000`). After each drill, immediately restore the line with `Ctrl + Z` (or `git checkout -- <file>`) so your viva demo stays clean.

---

### Drill 1 — Change Normal & Hover Button Colour
1. **Examiner request:** "Change the Login button colour to Buy-U teal."
2. **Search (`src/**`):** `UI: LOGIN BUTTON`
3. **File:** `src/components/auth/LoginForm.tsx`
4. **Existing code:** `bg-[#4E2A84] ... hover:bg-[#3D1E6B]`
5. **Modification:** Change to `bg-[#00A3A6] ... hover:bg-[#008386]`
6. **Expected result:** Only the Login submit button turns teal with dark-teal hover.
7. **Verbal explanation:** "This button uses Tailwind utility classes directly on the JSX `<button>`, so changing its hex class updates only the Login button without affecting other pages."
8. **Restore:** Press `Ctrl + Z` and save.

### Drill 2 — Change Button Text (Desktop & Mobile)
1. **Examiner request:** "Change 'Add to Cart' to 'Add to Bag' on the product page."
2. **Search (`src/**`):** `UI: ADD TO CART BUTTON` and `UI: MOBILE ADD TO CART BUTTON`
3. **File:** `src/components/listings/ProductDetailClient.tsx`
4. **Existing code:** `: "Add to Cart"` (desktop) and `isCartPending ? "Adding..." : "Add to Cart"` (mobile sticky bar)
5. **Modification:** Change both `"Add to Cart"` strings to `"Add to Bag"`.
6. **Expected result:** Both desktop and mobile product detail CTAs display "Add to Bag".
7. **Verbal explanation:** "ProductDetailClient renders a desktop CTA and a sticky mobile CTA bar below 1024px, so I update both to keep desktop and mobile consistent."
8. **Restore:** `Ctrl + Z` and save.

### Drill 3 — Change Text Size & Weight
1. **Examiner request:** "Make the 'Latest on Campus' heading larger and bolder."
2. **Search (`src/**`):** `UI: HOME RECOMMENDED & LATEST LISTINGS`
3. **File:** `src/components/home/HomeListingSection.tsx`
4. **Existing code:** `className="text-[20px] font-bold tracking-[-0.02em] text-[#14121A] sm:text-[22px]"`
5. **Modification:** Change to `text-[24px] font-extrabold ... sm:text-[28px]`.
6. **Expected result:** The heading increases in size and weight on both mobile and desktop.
7. **Verbal explanation:** "Tailwind's responsive prefix `sm:` sets the desktop size while the base class controls mobile."
8. **Restore:** `Ctrl + Z` and save.

### Drill 4 — Change Padding, Margin & Gap
1. **Examiner request:** "Increase spacing between product cards on the homepage."
2. **Search (`src/**`):** `UI: HOME RECOMMENDED & LATEST LISTINGS`
3. **File:** `src/components/home/HomeListingSection.tsx`
4. **Existing code:** Grid container `gap-3.5 sm:gap-4` and section `pt-4 pb-3`
5. **Modification:** Change to `gap-6` and `pt-8 pb-6`.
6. **Expected result:** Wider breathing room between cards and surrounding sections.
7. **Verbal explanation:** "`gap-*` controls grid spacing between cards, while `pt-*` / `pb-*` control top and bottom section padding."
8. **Restore:** `Ctrl + Z` and save.

### Drill 5 — Change Card Border Radius (Shared Component)
1. **Examiner request:** "Make product cards more square."
2. **Search (`src/**`):** `UI: PRODUCT CARD`
3. **File:** `src/components/marketplace/MarketplaceListingCard.tsx`
4. **Existing code:** `rounded-[20px]` on the outer card container
5. **Modification:** Change `rounded-[20px]` to `rounded-lg` (8px).
6. **Expected result:** Product cards become sharper across Home, Marketplace, Favourites, and Storefront.
7. **Verbal explanation:** "Because `MarketplaceListingCard` is our canonical shared card component, one edit updates all four listing surfaces consistently."
8. **Restore:** `Ctrl + Z` and save.

### Drill 6 — Replace a Logo
1. **Examiner request:** "Show how you would replace the navbar logo."
2. **Search (`src/**`):** `UI: NAVBAR LOGO`
3. **File:** `src/components/layout/SiteHeader.tsx`
4. **Existing code:** `src="/images/logo/buyu-logo-horizontal.png"`
5. **Modification:** Place new PNG/WebP in `public/images/logo/` and update `src` (e.g. `src="/images/logo/buyu-logo.png"`).
6. **Expected result:** The new logo appears across all signed-in member pages.
7. **Verbal explanation:** "Static images live in `public/images/`. Next.js serves them from `/images/...`, and `SiteHeader` is mounted globally in the member layout."
8. **Restore:** `Ctrl + Z` and save.

### Drill 7 — Replace Hero Image (Desktop & Mobile)
1. **Examiner request:** "Swap the signed-in homepage hero artwork."
2. **Search (`src/**`):** `UI: HOME HERO IMAGE`
3. **File:** `src/components/home/SearchHero.tsx`
4. **Existing code:** `<source media="(min-width: 1280px)" srcSet="/images/home/hero-campus-v4.webp" />` and `<img src="/images/home/hero-campus-v3.jpg" ... />`
5. **Modification:** Point `srcSet` (desktop) and `src` (mobile/tablet fallback) to the new file in `public/images/home/`.
6. **Expected result:** Desktop (`>=1280px`) and smaller screens display the updated hero artwork.
7. **Verbal explanation:** "We use an HTML `<picture>` element so wide desktop screens load the WebP widescreen composition while smaller screens load the mobile-friendly fallback."
8. **Restore:** `Ctrl + Z` and save.

### Drill 8 — Change an Icon
1. **Examiner request:** "Replace the ShoppingCart icon on the Add to Cart button with ShoppingBag."
2. **Search (`src/**`):** `UI: ADD TO CART BUTTON`
3. **File:** `src/components/listings/ProductDetailClient.tsx`
4. **Existing code:** `<ShoppingCart className="h-4 w-4" aria-hidden="true" />`
5. **Modification:** Import `ShoppingBag` from `lucide-react` and swap `<ShoppingCart ... />` to `<ShoppingBag ... />`.
6. **Expected result:** The button displays a bag icon instead of a cart icon.
7. **Verbal explanation:** "Buy-U uses `lucide-react` SVG icons with `aria-hidden="true"` so screen readers announce only the button text."
8. **Restore:** `Ctrl + Z` and save.

### Drill 9 — Change an Input Placeholder
1. **Examiner request:** "Update the search bar placeholder on the homepage."
2. **Search (`src/**`):** `UI: HOME HERO IMAGE`
3. **File:** `src/components/home/SearchHero.tsx`
4. **Existing code:** `placeholder="Search products, food and services..."` (and mobile drawer in `SiteHeader.tsx` uses `placeholder="Search Buy-U..."`)
5. **Modification:** Change placeholder text to `"Search textbooks, food, or tutoring..."`.
6. **Expected result:** The hero search input displays the updated prompt text.
7. **Verbal explanation:** "This is a controlled `<input>` inside `SearchHero.tsx` that submits the query string to `/marketplace?q=...`."
8. **Restore:** `Ctrl + Z` and save.

### Drill 10 — Locate a Specific Database Query
1. **Examiner request:** "Show where Buy-U connects to Supabase and queries recommendations."
2. **Search (`src/**`):** `DATABASE:` and `LOGIC: RECOMMENDATIONS`
3. **Files:** `src/lib/supabase/server.ts` (`createSupabaseServerClient`) and `src/app/page.tsx` (`supabase.rpc("get_member_recommendations", ...)`)
4. **Existing code:** `createServerClient(env.url, env.anonKey, { cookies })` and `supabase.rpc("get_member_recommendations", { p_exclude: latest })`
5. **Modification:** Read-only walkthrough (no edit needed).
6. **Expected result:** Examiner sees clear separation between cookie-authenticated RLS client and SQL RPC execution.
7. **Verbal explanation:** "Server Components use the cookie-backed Supabase client so Row-Level Security applies automatically, then call our PostgreSQL RPC `get_member_recommendations`."
8. **Restore:** N/A (read-only).

### Drill 11 — Trace a Button from Frontend to Backend
1. **Examiner request:** "Trace what happens when a seller verifies a buyer's pickup PIN."
2. **Search (`src/**`):** `UI: SELLER ORDER DETAILS` → `LOGIC: PICKUP PIN VERIFY`
3. **Files:** `src/components/orders/SellerOrderDetails.tsx` → `src/app/orders/actions.ts` (`verifySellerPickupPinAction`) → `docs/sql/phase-10o-unified-order-completion.sql`
4. **Existing code:** Form submits 6-digit PIN → Server Action validates session & pickup window → calls Supabase RPC to verify PIN hash and mark order completed.
5. **Modification:** Read-only walkthrough.
6. **Expected result:** Clear end-to-end trace from React Client Component → Next.js Server Action → PostgreSQL RPC.
7. **Verbal explanation:** "The browser never checks the PIN directly; it calls a Next.js Server Action which verifies seller ownership, enforces food pickup windows, and completes the order atomically in PostgreSQL."
8. **Restore:** N/A (read-only).

### Drill 12 — Explain an Actual Business Rule (Commission, Payment, Rewards, or Email)
1. **Examiner request:** "Explain how platform commission and payment verification work."
2. **Search (`src/**`):** `LOGIC: PLATFORM COMMISSION` and `LOGIC: UNIFIED CHECKOUT PAYMENT CONFIRM`
3. **Files:** `src/lib/orders/pricing.ts` and `src/lib/payments/toyyibpay-server.ts`
4. **Existing code:** `PLATFORM_COMMISSION_RATE = 0.02`, `TOYYIBPAY_FPX_FEE_SEN = 100`, `confirm_checkout_payment_atomic`.
5. **Modification:** Read-only walkthrough.
6. **Expected result:** Examiner sees integer-sen precision and server-side ToyyibPay verification.
7. **Verbal explanation:** "We store all currency in integer sen so `Math.round(subtotalSen * 0.02)` never suffers floating-point rounding drift. Buyers pay one RM1.00 FPX fee per unified checkout. After ToyyibPay returns, our server independently calls `getBillTransactions` before running `confirm_checkout_payment_atomic`."
8. **Restore:** N/A (read-only).

### Drill 13 — Explain Default In-Stock Filtering & Mobile Quick Access
1. **Examiner request:** "How does Buy-U hide sold-out items by default, and where is the mobile Quick Access menu?"
2. **Search (`src/**`):** `LOGIC: DEFAULT IN-STOCK FILTER` and `UI: MOBILE QUICK ACCESS GRID`
3. **Files:** `src/lib/marketplace/in-stock.ts` (`resolveMarketplaceInStock`), `src/lib/home.ts` (`isListingAvailableForDiscovery`), and `src/components/layout/SiteHeader.tsx` (`#mobile-nav-drawer`)
4. **Verbal explanation:** "In Marketplace, `resolveMarketplaceInStock` defaults to ON (0 active filters) and only stores a user-scoped cookie if the user turns it OFF, resetting back to ON on login or Reset Filters. On mobile, `SiteHeader.tsx` renders a compact 3×2 Quick Access Grid so buyers can reach My Orders, Favourites, Messages, Notifications, My Rewards, and My Account in one tap while still hiding Seller Hub from staff."

### Drill 14 — Answer Examiner Questions on Known System Limitations Honestly
1. **Examiner request:** "What are the main limitations or FYP sandbox trade-offs in your current system?"
2. **Natural sample answer:**
   - **Simulated refunds & withdrawals:** "Buyer FPX payments use the live ToyyibPay Sandbox gateway, while refunds and seller bank withdrawals are simulated with full PostgreSQL ledger and audit records because live bank payout APIs require a registered business account."
   - **ToyyibPay Sandbox browser-Back `status="4"` behaviour:** "If a buyer presses browser Back from ToyyibPay Sandbox, the gateway records a pending `status="4"` entry. Our fail-closed safeguard intentionally blocks retry, cancellation, and coupon release while status is uncertain to prevent double payment."
   - **Rule-based recommendations:** "Our recommendation engine uses a deterministic weighted SQL formula (`4×Interest + 3×Favourite + 2×RecentView`) rather than a trained ML model, which keeps it transparent and instant with zero training data lag for a campus-scale catalogue."
   - **In-memory AI rate limit & `.limit(50)` catalogue query:** "Both are documented as lightweight campus-scale choices that can be upgraded to Redis/DB pagination if Buy-U scales beyond UMSKAL."
