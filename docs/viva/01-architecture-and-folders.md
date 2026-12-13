# 01 — Buy-U Architecture & Folder Map

## Technology Stack
- **Frontend & Server Framework:** Next.js 16 (App Router, React 19, TypeScript)
- **Styling:** Tailwind CSS v4 + global tokens (`src/app/globals.css`) + 5 scoped CSS Modules
- **Backend & Database:** Supabase — **Auth** (sessions & email verification), **PostgreSQL 17.12** (tables, RLS policies, atomic RPCs, triggers), **Storage** (private/public buckets for listing photos, avatars, dispute evidence, chat/service attachments), and **Realtime** (live chat & notification updates)
- **Payments:** ToyyibPay FPX Sandbox (Malaysia online banking; migrated to corrected sandbox merchant account)
- **Hosting & Domain:** Vercel (`buyu.umskal`, commit `ec2f8fb`); primary public address `https://buyu-umskal.vercel.app/` (previous `https://buy-u-fyp-sandbox.vercel.app/` kept active for historical compatibility)
- **Email & AI:** Nodemailer (Gmail SMTP outbox via `buyu_email.outbox`) + Google Gemini (`gemini-3.5-flash-lite`) with optional OpenRouter fallback (`openai/gpt-5-mini`)

## Folder Responsibilities
```text
Buy-U-v2/
├── public/images/           # Static logos, hero artwork, auth banner, Yubi avatar, email assets
├── docs/sql/                # Versioned Supabase SQL migrations, RPCs, verify & rollback scripts
├── docs/viva/               # This 5-part Developer & Viva Handbook
├── scripts/                 # Focused Node automated tests (*.test.mjs)
└── src/
    ├── app/                 # 53 App Router pages, 19 API/route handlers, 12 Server Action files, 47 loading skeletons
    │   ├── page.tsx         # "/" -> LandingPage (signed-out) OR Member Homepage (signed-in)
    │   ├── api/             # ToyyibPay verify/callback, AI routes, exports, Rewards worker, signed media
    │   ├── seller/          # Seller Hub routes & actions
    │   ├── admin/           # Admin Console routes & actions
    │   └── (buyer routes)   # /marketplace, /listing/[id], /cart, /checkout, /orders, /rewards, /free-items, /messages
    ├── components/          # UI grouped by feature (25 domain folders)
    │   ├── layout/          # SiteHeader.tsx (global navbar) & SiteFooter.tsx (global footer)
    │   ├── landing/         # Signed-out landing page + landing.module.css
    │   ├── home/            # Signed-in homepage (SearchHero, CategoryGrid, DiscoveryBanners, HomeListingSection, SellerCta)
    │   ├── marketplace/     # MarketplaceListingCard.tsx (canonical shared card), filter bar, shell
    │   ├── listings/        # ProductDetailClient.tsx (/listing/[id])
    │   ├── auth/            # AuthLayout, LoginForm, RegisterForm, PasswordInput
    │   ├── cart/ checkout/ orders/ # Cart, unified FPX checkout, BuyerOrderDetails, SellerOrderDetails
    │   ├── seller/ admin/ rewards/ storefront/ messages/ free-items/ ai/
    └── lib/                 # Pure business logic, validation, DB helpers & external integrations
        ├── supabase/        # client.ts (browser), server.ts (cookie RSC/actions), service.ts (admin/worker)
        ├── auth/            # validation.ts (UMSKAL student/staff domains & matric checks)
        ├── orders/          # pricing.ts (2% commission, RM1 FPX fee), lifecycle.ts (PIN & status rules)
        ├── financials/      # policy.ts (72h buyer protection, refunds, withdrawals), bank-encryption.ts
        ├── payments/        # toyyibpay.ts, toyyibpay-server.ts, late-payment-server.ts
        ├── rewards.ts       # Coupon/points helpers, automatic issuance limit floor division
        ├── analytics/       # metrics.ts (Admin & Seller analytics)
        ├── email/           # gmail.ts (SMTP), templates.ts (HTML), worker.ts (outbox processor)
        └── ai/              # gemini.ts (Gemini + OpenRouter fallback), knowledge.ts, prompts.ts
```

## Implemented vs. Legacy / Unused / Retired Code
Do **not** edit legacy files during a live viva — they are kept untouched for reference only and marked `// LEGACY (UNUSED)` at line 1:
- `src/components/home/EditorialHero.tsx` → replaced by `src/components/home/SearchHero.tsx`
- `src/components/home/ServicesAndFreeColumns.tsx` → replaced by `src/components/home/DiscoveryBanners.tsx`
- `src/components/marketplace/ListingCard.tsx` → replaced by `src/components/marketplace/MarketplaceListingCard.tsx`
- **Retired / Removed features:** Legacy service-request RPCs (replaced by unified service checkout), physical return workflows (campus disputes use partial/full refund or release), and AI Business Insights (removed; only Yubi Help Assistant & AI Listing Description Assistant exist).
- **On hold:** FYP Settlement Simulator remains on hold (withdrawals use the existing simulated withdrawal workflow).
