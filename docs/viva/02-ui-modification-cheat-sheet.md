# 02 — UI Modification Cheat Sheet

## How Styling Works in Buy-U
1. **Global CSS Tokens (`src/app/globals.css`, marker `UI: GLOBAL BRAND COLOURS`)**:
   - Defines `@theme inline` and `:root` variables (`--bu-purple: #4e2a84`, `--bu-teal: #00a3a6`, `--bu-blue: #1d70b8`, `--bu-paper: #f7f7f9`).
   - Editing `--bu-purple` changes CSS Modules and elements using `var(--bu-purple)`.
2. **Component-Level Tailwind Classes (Most React Components)**:
   - Most buttons/cards use direct Tailwind classes (`bg-[#4E2A84] hover:bg-[#381C63]`, `rounded-xl`, `px-5`, `text-sm font-bold`).
   - Editing one class changes **only that specific element** — ideal for safe single-element viva demos.
3. **5 Active CSS Modules**:
   - `src/components/landing/landing.module.css` (`UI: LANDING PAGE STYLES`)
   - `src/components/home/seller-cta.module.css`
   - `src/components/home/discovery-banners.module.css`
   - `src/components/rewards/rewards.module.css`
   - `src/components/loading/skeleton.module.css`

## Desktop vs. Mobile Independent Elements (Watch Out!)
Some elements have **two separate JSX blocks** (one for desktop, one for mobile):
- **Add to Cart button on `/listing/[id]`** (`ProductDetailClient.tsx`):
  - Desktop CTA: `UI: ADD TO CART BUTTON` (~line 991)
  - Mobile sticky bottom bar (`< 1024px`): `UI: MOBILE ADD TO CART BUTTON` (~line 1667)
- **Homepage Hero Image** (`SearchHero.tsx`, `UI: HOME HERO IMAGE`):
  - Desktop (`min-width: 1280px`): `/images/home/hero-campus-v4.webp`
  - Smaller screens / fallback `<img>`: `/images/home/hero-campus-v3.jpg`
- **Public Landing Hero Image** (`LandingPage.tsx`, `UI: LANDING HERO`):
  - `<picture>` switches between `hero-cinematic-portrait`, `tablet-portrait`, `tablet-landscape`, and `landscape` (`.avif` / `.webp`) in `public/images/landing/`.
- **Global Navbar & Mobile Quick Access** (`SiteHeader.tsx`, `UI: NAVBAR LOGO` & `UI: MOBILE QUICK ACCESS GRID`):
  - Has a separate desktop nav bar (`hidden lg:flex`) and mobile drawer (`#mobile-nav-drawer`, `lg:hidden`) with a 3×2 Quick Access grid (`My Orders`, `Favourites`, `Messages`, `Notifications`, `My Rewards`, `My Account`) and `Explore Buy-U` links.
- **Homepage CTA Pill Banner** (`SellerCta.tsx` + `seller-cta.module.css`, `UI: HOMEPAGE CTA BANNER` & `UI: HOMEPAGE CTA STYLES`):
  - Renders a horizontal frosted-lavender pill on desktop (`linear-gradient(110deg, #f0ebfa 0%, #faf9fc 48%, #e7e4f5 100%)`) and a compact rounded card on mobile, with separate student vs staff (buyer-only) wording.
- **Search Clear `X` Button** (`SearchHero.tsx`, `FreeItemsClient.tsx`, `SiteHeader.tsx`, `OrderList.tsx`):
  - Uses `[&::-webkit-search-cancel-button]:hidden` to hide the browser's native clear icon so only Buy-U's custom circular `X` button shows.

## Active Public Image Paths (`public/images/`)
- **Logos:** `/images/logo/buyu-logo-horizontal.png` (Navbar & Auth), `/images/logo/buyu-logo.png` (Footer)
- **Auth:** `/images/auth/umskal-campus.jpg`
- **Public Landing:** `/images/landing/hero-cinematic-*.{avif,webp}`, `/images/landing/story-student-exchange.webp`, `/images/landing/coastal-sunset.webp`
- **Signed-in Home:** `/images/home/hero-campus-v4.webp`, `/images/home/hero-campus-v3.jpg`, `/images/home/campus-services.webp`, `/images/home/free-items.webp`, `/images/home/seller-cta-*.{webp,avif}`
- **Free Items:** `/images/free-items/hero-free-items.webp`
- **Yubi AI:** `/images/yubi/yubi-avatar.jpg`
- **Emails:** `/images/email/welcome-mascot.png`, `/images/email/welcome-waves.png`

*(See `00-QUICK-REFERENCE.md` for the full page-by-page marker table.)*
