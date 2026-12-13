# 00 — Buy-U Viva Quick Reference (Live Lookup)

## VS Code / Antigravity Navigation Shortcuts
- **`Ctrl + P`**: Open any file by name (e.g. type `LoginForm` or `pricing.ts`).
- **`Ctrl + F`**: Search inside the currently open file.
- **`Ctrl + Shift + F`**: Search across the codebase.
  - **IMPORTANT:** In the **"files to include"** box, type **`src/**`** so search results show only real code and exclude `docs/viva/*.md`!
- **`F12`**: Jump directly to the definition of a function, component, or variable under your cursor.
- **`Shift + F12`**: Show every file in the project that calls/uses the selected function or component.

---

## Instant UI & Feature Lookup Table

| Examiner Request | Search Marker (`src/**`) | Exact File Path | Component / Function | Key Class / Asset / Code | Scope |
|---|---|---|---|---|---|
| Change global brand colour | `UI: GLOBAL BRAND COLOURS` | `src/app/globals.css` | `@theme inline` / `:root` | `--bu-purple: #4e2a84` | CSS Modules & token users |
| Change landing page hero/buttons | `UI: LANDING HERO` | `src/components/landing/LandingPage.tsx` + `landing.module.css` | `LandingPage` | `/images/landing/hero-cinematic-*.webp`, `.primary` | `/` (signed-out) |
| Change Login button colour/text | `UI: LOGIN BUTTON` | `src/components/auth/LoginForm.tsx` | `LoginForm` | `bg-[#4E2A84] hover:bg-[#3D1E6B]` | `/login`, `/admin/login` |
| Change Register button colour/text | `UI: REGISTER BUTTON` | `src/components/auth/RegisterForm.tsx` | `RegisterForm` | `bg-[#4E2A84]` | `/register` |
| Change Auth campus photo / logo | `UI: AUTH BANNER IMAGE` | `src/components/auth/AuthLayout.tsx` | `AuthLayout` | `/images/auth/umskal-campus.jpg` | Auth pages |
| Change Navbar logo / links (Desktop) | `UI: NAVBAR LOGO` | `src/components/layout/SiteHeader.tsx` | `SiteHeader` | `/images/logo/buyu-logo-horizontal.png` | **All member pages** |
| Change Mobile Quick Access Grid / Drawer | `UI: MOBILE QUICK ACCESS GRID` | `src/components/layout/SiteHeader.tsx` | `SiteHeader` (`#mobile-nav-drawer`) | 3×2 grid (`My Orders`, `Favourites`, `Messages`, `Notifications`, `My Rewards`, `My Account`) | **All member pages (mobile `<1024px`)** |
| Change Homepage CTA Pill Banner (Student/Staff) | `UI: HOMEPAGE CTA BANNER` / `UI: HOMEPAGE CTA STYLES` | `src/components/home/SellerCta.tsx`, `seller-cta.module.css` | `SellerCta` | Frosted lavender pill (`#f0ebfa` → `#e7e4f5`), `/images/home/seller-cta-mascot.webp` | `/` (signed-in) |
| Change Footer logo / links | `UI: SITE FOOTER` | `src/components/layout/SiteFooter.tsx` | `SiteFooter` | `/images/logo/buyu-logo.png` | **All pages** |
| Change Homepage Hero image (desktop & mobile) | `UI: HOME HERO IMAGE` | `src/components/home/SearchHero.tsx` | `SearchHero` | Desktop `>=1280px`: `/images/home/hero-campus-v4.webp`; fallback: `/images/home/hero-campus-v3.jpg` | `/` (signed-in) |
| Change Homepage Categories / Promos | `UI: HOME CATEGORY GRID` / `UI: HOME PROMO BANNERS` | `src/components/home/CategoryGrid.tsx`, `DiscoveryBanners.tsx` | `CategoryGrid`, `DiscoveryBanners` | `/images/home/campus-services.webp`, `/images/home/free-items.webp` | `/` (signed-in) |
| Change Shared Product Card | `UI: PRODUCT CARD` | `src/components/marketplace/MarketplaceListingCard.tsx` | `MarketplaceListingCard` | `rounded-[20px]`, quick-add `bg-[#4E2A84]` | **Home, Marketplace, Favourites, Storefront** |
| Change Add to Cart (Desktop) | `UI: ADD TO CART BUTTON` | `src/components/listings/ProductDetailClient.tsx` | `ProductDetailClient` | `bg-[#4E2A84] hover:bg-[#381C63]` (desktop CTA) | `/listing/[id]` desktop |
| Change Add to Cart (Mobile sticky bar) | `UI: MOBILE ADD TO CART BUTTON` | `src/components/listings/ProductDetailClient.tsx` | `ProductDetailClient` | Sticky bottom bar `bg-[#4E2A84]` (`<1024px`) | `/listing/[id]` mobile |
| Change Create / Edit Listing form | `UI: CREATE LISTING FORM` / `UI: EDIT LISTING FORM` | `src/components/seller/SellListingForm.tsx`, `EditListingForm.tsx` | `SellListingForm`, `EditListingForm` | Form sections, photo upload, submit CTA | `/sell`, `/sell/[id]` |
| Change Storefront banner & logo | `UI: STOREFRONT BANNER & LOGO` | `src/components/storefront/StorefrontIdentityHeader.tsx` | `StorefrontIdentityHeader` | Seller banner + avatar header | `/store/[sellerId]` |
| Change Cart handover notice / Checkout CTA | `UI: CART HANDOVER NOTICE` | `src/components/cart/CartClient.tsx` | `CartClient` | `#FFFBEA` notice, `Proceed to Checkout` | `/cart` |
| Change Checkout FPX button | `UI: CHECKOUT PAY BUTTON` | `src/components/checkout/CheckoutClient.tsx` | `CheckoutClient` | Unified FPX checkout button | `/checkout` |
| Change Buyer Order PIN / safety reminder | `UI: ORDER COLLECTION REMINDER` | `src/components/orders/BuyerOrderDetails.tsx` | `BuyerOrderDetails` | `#F0EDF7` reminder, `Order Completion PIN` | `/orders/[orderId]` |
| Change Seller Order PIN verify UI | `UI: SELLER ORDER DETAILS` | `src/components/orders/SellerOrderDetails.tsx` | `SellerOrderDetails` | 6-digit PIN verification input | `/seller/orders/[orderId]` |
| Change Messaging / Send button | `UI: MESSAGING INTERFACE` | `src/components/messages/MessagesClient.tsx` | `MessagesClient` | Chat list, offer card, composer | `/messages` |
| Change Free Items noticeboard | `UI: FREE ITEMS NOTICEBOARD` | `src/components/free-items/FreeItemsClient.tsx` | `FreeItemsClient` | `/images/free-items/hero-free-items.webp`, disclaimer | `/free-items` |
| Change Seller Withdrawals / Analytics | `UI: SELLER EARNINGS & WITHDRAWALS` / `UI: SELLER ANALYTICS` | `SellerWithdrawalsClient.tsx`, `SellerAnalyticsClient.tsx` | `SellerWithdrawalsClient`, `SellerAnalyticsClient` | Balance KPIs, withdrawal form, charts | `/seller/withdrawals`, `/seller/analytics` |
| Change Rewards page / voucher card | `UI: REWARDS BALANCE` / `UI: REWARDS COUPON CARD` | `src/app/rewards/page.tsx`, `CouponVoucherCard.tsx` | `RewardsPage`, `CouponVoucherCard` | Points ledger, voucher cards, claim/redeem | `/rewards` |
| Change Admin Sidebar / Dashboard / Disputes / Portal | `UI: ADMIN SIDEBAR`, `UI: ADMIN OVERVIEW`, `UI: ADMIN DISPUTE`, `UI: ADMIN MANAGEMENT PORTAL` | `AdminSidebar.tsx`, `AdminDashboardClient.tsx`, `AdminDisputesClient.tsx`, `AdminPlatformPortalClient.tsx` | Admin Console components | Admin cards, tables, resolution controls | `/admin/*` |
| Change Yubi AI widget / Listing AI | `UI: YUBI CHAT BUTTON` / `UI: AI LISTING DESCRIPTION` | `BuyUAssistantWidget.tsx`, `AiListingDescriptionAssistant.tsx` | `BuyUAssistantWidget`, `AiListingDescriptionAssistant` | `/images/yubi/yubi-avatar.jpg`, Gemini API | Global widget / `/sell` |
| Locate Database connections | `DATABASE:` | `src/lib/supabase/{client,server,service}.ts` | `getSupabaseBrowserClient`, `createSupabaseServerClient`, `getServerServiceClient` | Browser anon / Server cookie / Service role | App-wide |
| Explain Email validation & Signup callback | `LOGIC: EMAIL VALIDATION` / `LOGIC: SIGNUP & RECOVERY CALLBACK` | `src/lib/auth/validation.ts`, `src/app/auth/callback/route.ts` | `validateUniversityEmail`, `GET` | `@iluv.ums.edu.my` (student) / `@ums.edu.my` (staff); `/auth/callback?flow=signup` clears session for manual login | Registration & login |
| Explain Default In-Stock & Discovery Availability | `LOGIC: DEFAULT IN-STOCK FILTER` / `LOGIC: HOMEPAGE DISCOVERY AVAILABILITY` | `src/lib/marketplace/in-stock.ts`, `src/lib/home.ts` | `resolveMarketplaceInStock`, `isListingAvailableForDiscovery` | Default `In Stock Only = ON` (`buyu_in_stock_pref` cookie); sold-out items excluded before slicing | `/marketplace` & `/` |
| Explain Commission, Multi-Seller & Make Offer | `LOGIC: PLATFORM COMMISSION` / `LOGIC: MULTI-SELLER CHECKOUT PLAN` / `LOGIC: MAKE OFFER CHECKOUT PLAN` | `src/lib/orders/pricing.ts` | `calculateOrderFinancials`, `prepareCartOrderPlans`, `prepareOfferOrderPlan` | `0.02` (2%) + `100` sen (`RM1.00`) per checkout; offers min RM2, 30-min hold | Checkout & orders |
| Explain Payment verification & Retry guard | `API: PAYMENT VERIFICATION` / `LOGIC: UNIFIED CHECKOUT PAYMENT CONFIRM` / `LOGIC: PAYMENT RETRY SAFEGUARD` | `verify/route.ts`, `callback/route.ts`, `toyyibpay-server.ts` | `verifyAndReconcileBillPayment`, `getBillResumeError` | `confirm_checkout_payment_atomic` (unified); blocks Pay Now on unresolved `status="2"/"4"` | Payments |
| Explain Pickup PIN | `LOGIC: PICKUP PIN` | `src/app/orders/actions.ts` | `revealOrderCompletionPinAction`, `verifySellerPickupPinAction` | 6-digit PIN + 72h protection window | Handover |
| Explain Recommendations | `LOGIC: RECOMMENDATIONS` | `src/app/page.tsx` + `phase-ic-account-personalisation.sql` | `get_member_recommendations` | Weights: Interest `4`, Favourite `3`, 30d View `2`; max `12` | Member homepage |
| Explain Transactional Emails | `API: GMAIL SMTP TRANSPORT` / `UI: EMAIL TEMPLATE` | `src/lib/email/{gmail,templates,worker}.ts` | `createGmailTransport`, `renderEmail` | `buyu_email.outbox` (4 kinds) | Outbound emails |
