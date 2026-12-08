# Buy-U — Design System v2.0

**Design direction:** Soft Contemporary Commerce  
**Status:** Locked visual direction — implementation specification  
**Scope:** Public marketplace, member experience, Seller Hub and Admin Portal  
**Baseline:** 28 November 2026  
**Platform:** Buy-U: A Community-Based University Marketplace for Student Commerce and Entrepreneurship (UMSKAL)

> Design a real campus commerce product, not a generic retail template. Make browsing inviting, transactions reassuring and business operations efficient. One brand, one component language, different layouts for different tasks.

## 1. Authority and change control

This document replaces the Bori-style editorial visual direction for future UI work. The approved visual references are the final Marketplace and revised Home mockups below. They establish the intended appearance, not new business requirements or literal production data.

- **Locked:** existing Buy-U logo and official brand palette; Soft Contemporary Commerce direction; shared Geist Sans typography; soft neutral surfaces; public navigation structure; five marketplace browsing tabs; desktop left filter panel; consistent listing cards; dedicated dashboard sidebar direction.
- **Implementation defaults:** exact spacing, breakpoints, elevation, font sizes and component dimensions specified below. These are reproducible design choices inferred from the approved references, not extracted CSS from the generated images. Adjust only when needed for accessibility or responsive usability, documenting deviations.
- **Not authorized:** changes to payment, checkout, stock, disputes, refunds, withdrawal, access-control or other business rules; introducing functionality merely because it appears in a mockup; broad database migrations or deployment.
- **Precedence:** confirmed business rules and security > accessibility and responsive usability > this design specification > visual reference details > legacy styling. When a reference contradicts real data or functionality, keep the correct behaviour and adapt the visual design.
- Seller Hub, Admin Portal and other pages have not yet received individually approved mockups. Their specifications below extend the locked visual language and should be reviewed visually before final acceptance.
- Update this file through an explicit design decision, not by silently changing global tokens or creating a separate style for each page.

## 2. Approved reference images

### R01 — Marketplace (primary catalogue reference)

![Approved Buy-U marketplace concept](docs/design/references/marketplace-approved.png)

Use this reference for the floating white navigation, warm off-white background, compact campus illustration, oversized dark title, five equal category tabs, white rounded filter panel and tightly aligned image-led listing cards.

### R02 Revised — Search-first Campus Marketplace (active Homepage reference)

![Approved Buy-U Search-first Homepage concept](docs/design/references/home-search-first-approved.png)

Supersedes the earlier R02 homepage layout below (preserved for historical documentation). Use this reference for the full-width centered search-first campus hero (`BUY-U CAMPUS MARKETPLACE`, `What are you looking for today?`, white pill search bar with integrated purple submit button, `Explore Marketplace` / `Start Selling` links, text-free lavender campus illustration), compact 7-card `Explore Categories` strip (`Other Things` visual shortcut), `Latest on Campus` (first 6 listings in a 6-column desktop grid using the refined shared listing card with restored star ratings and simplified availability), equal-width `Campus Services` and `Free Items` illustrated discovery banners, `More Campus Finds` (remaining non-duplicated listings), and scroll-aware public navbar search (hidden while hero search is visible, restored when scrolled past).

### R02 — Home (superseded historical concept)

![Approved Buy-U homepage concept](docs/design/references/home-approved.png)

Preserved for historical documentation. Replaced by **R02 Revised — Search-first Campus Marketplace** above.

### R03 — Seller Hub Overview (approved workspace reference)

![Approved Buy-U Seller Hub overview concept](docs/design/references/seller-overview-approved.png)

Use this reference for **Soft Contemporary Workspace**, the operational extension of Soft Contemporary Commerce for Seller Hub: floating softly rounded left sidebar (`240–260px`, `20–24px` radius), solid brand-purple active navigation pill, separate `Explore Buy-U` same-tab navigation group (`Home`, `Marketplace`, `Free Items`), soft purple `Grow your business` bottom CTA (`+ Create Listing`), compact workspace top header with circular white global utility controls, 70/30 modular Overview grid (4 KPI cards led by a solid-purple `Net sales` card, full-width `Sales performance` chart, side-by-side `Recent orders` and `Top listings` on the left; `Earnings breakdown` donut, `Needs attention`, and `Customer reviews` on the right).

### R04 — Seller Hub Listings Management (approved workspace reference)

![Approved Buy-U Seller Hub listings concept](docs/design/references/seller-listings-approved.png)

Use this reference for Seller Hub Listings Management (`/seller/listings`): inherits the exact SH01 sidebar (`Listings` active) and top header (`My Listings` + right-aligned `+ Create Listing`), four filter-shortcut KPI cards led by solid-purple `Total listings`, five rounded browsing type tabs (`All Listings`, `Student Business`, `Pre-loved`, `Food`, `Services`), full-width white rounded table card with compact search + status + specific category + sort toolbar, 7-column listing table (`Listing`, `Category` showing exact seller-selected taxonomy pill, `Price (RM)`, `Stock`, `Status`, `Updated`, `Actions` 3-dot dropdown menu), and 10-per-page pagination footer.

### R05 — Seller Orders (approved workspace reference)

![Approved Buy-U Seller Orders concept](docs/design/references/seller-orders-approved.png)

Use this reference for Seller Orders (`/seller/orders`): inherits the SH01 sidebar (`Orders` active) and top header (`Seller Orders`), omits duplicate summary KPI cards, presents six status tabs (`All`, `Awaiting Payment`, `In Progress`, `Completed`, `Refund & Dispute`, `Cancelled`) with live counts, search + `All Types / Products / Services` + `Newest / Oldest` toolbar, full-width compact management table (`Order`, `Customer`, `Items`, `Type`, `Amount (RM)`, `Status`, `Actions` 3-dot menu), and 10-per-page pagination with preserved URL filter context.

### R06 — Seller Order Details (approved workspace reference)

![Approved Buy-U Seller Order Details concept](docs/design/references/seller-order-details-approved.png)

Use this reference for Seller Order Details (`/seller/orders/[orderId]`): inherits the SH01 sidebar (`Orders` active) and global header utility icons without duplicating the generic Orders heading; displays `Back to Orders`, clean bold Geist Sans `Order #BU-...` reference, buyer name + MYT timestamp, and upper-right status indicator only. Uses a 65/35 two-column workspace: left column holds `Order Progress` timeline, `Purchased Items`, conditional `Collection Details` or `Service Details`, conditional `Refund & Dispute`, and conditional `Verified Purchase Reviews`; right column holds dedicated `Order Actions`, `Payment & Earnings`, and conditional `Buyer Protection`.

### R07 — Seller Analytics (approved workspace reference)

![Approved Buy-U Seller Analytics concept](docs/design/references/seller-analytics-approved.png)

Use this reference for Seller Analytics (`/seller/analytics`): inherits the SH01 sidebar (`Analytics` active) and top header (`Seller Analytics` / `Understand your sales, earnings and listing performance.`). Displays compact rounded reporting period pills (`Last 7 Days`, `Last 30 Days`, `Last 90 Days`, `This Month`, `All Time`, `Custom` popover) alongside outlined `Export CSV`; 4 primary KPI cards led by solid-purple `Net Sales` (`Verified Paid Orders` with completed cohort context, `Physical Units Purchased`, `Average Order Value`); 65/35 `Net Sales Trend (MYT)` chart with actual activity footer + `Revenue Breakdown` card; 3-card supporting row (`Listing Engagement`, `Service Performance`, `Top-performing Listings` by estimated net revenue); and full-width `Listing Performance` table with search, 5 type filters (`All Types`, `Student Business`, `Pre-loved`, `Food`, `Services`), deterministic sort, linked listing titles (plain text for deleted listings), and 10-per-page pagination. All SH05-A metric definitions, MYT boundaries, and CSV export rules remain authoritative.

### R08 — Seller Disputes (approved workspace reference)

![Approved Buy-U Seller Disputes concept](docs/design/references/seller-disputes-approved.png)

Use this reference for Seller Disputes (`/seller/disputes`): inherits the complete SH01 sidebar (`Disputes` active) and top header (`Seller Disputes` / role-neutral description). Displays four compact interactive status summary cards (`All Disputes`, `Open`, `Under Review`, `Resolved`) as the primary status filter; a 36/64 split-panel workspace on desktop (and list-to-detail navigation on mobile): left panel holds search, Reporter filter (`All Reporters`, `Buyer`, `Seller`), sort (`Newest First`, `Oldest First`), compact selectable case rows with purchased item thumbnail and authoritative financial status, and 6-per-page pagination; right panel holds selected dispute header with direct `View Order Details` button (no 3-dot menu, no admin controls), compact associated order summary, 3 internal tabs (`Case Details`, `Financial Summary`, `Evidence (N)`), `Case Summary` + `Payment & Earnings` breakdown, 3-step `Case Timeline` + separate settlement status, `Reports & Responses`, `Buy-U Admin Resolution`, private authorized evidence previews, and the conditional seller response form strictly for eligible buyer-reported open/under-review cases. Shareable `?case=<id>` selection (with `#dispute-<id>` compatibility) and explicit inaccessible-case handling preserve all SH06-A and FOD07-H rules.

### R10 — Bank Account (approved workspace reference)

![Approved Buy-U Seller Bank Account concept](docs/design/references/seller-bank-account-approved.png)

Use this reference for Seller Bank Account (`/seller/bank`): inherits the complete SH01 sidebar (`Bank Account` active) and top header (`Bank Account` / `Manage your registered payout account for seller withdrawals.`). Uses a 60/40 two-column layout: left column holds the primary `Registered Payout Account` card (masked summary, `Account Details Validated` badge, MYT last-updated timestamp, explicit handling for active/empty/deactivated/re-registration-required/unavailable states, and on-demand primary purple `Replace Account` / `Register Bank Account` button opening an accessible modal dialog) above a compact `Account Management` card (outlined danger `Deactivate Account` button opening a confirmation dialog); right column holds `Security & Privacy` (3 concise rows clarifying internal format validation) and a `Seller Withdrawals` shortcut card (`View Withdrawals`). Omits any standalone FYP Simulation card; retains the simulation disclosure inside the registration/replacement confirmation form.

### R11-A — Seller Hub Storefront Editor (approved workspace reference)

![Approved Buy-U Seller Hub Storefront Editor concept](docs/design/references/seller-storefront-approved.png)

Use this reference for Seller Hub Storefront Editor (`/seller/storefront`): inherits the complete SH01 sidebar (`Storefront` active) and top header (`Storefront` / `Customize your public UMS shop profile and availability.`), with no duplicate heading and no summary KPI cards above the editor. Uses a 55/45 two-column workspace: left column holds `Storefront Identity` (required Name 60 chars, optional Bio 500 chars, optional Pickup Hours & Business Info), `Brand Appearance` (side-by-side Logo 1:1 and Banner ~4:1 upload/adjust/remove with reusable Canvas adjustment dialog), `Availability` (accessible Open/Closed switch), and one primary solid-purple `Save Storefront` CTA; right column holds a live `Public Storefront Preview` (shared identity presentation, representative `Listings (Preview)` up to 3 published items, compact `View Storefront` link) and one concise privacy note.

### R11-B — Buyer-facing Public Storefront (approved commerce reference)

![Approved Buy-U Buyer-facing Public Storefront concept](docs/design/references/public-storefront-approved.png)

Use this reference for the buyer-facing Public Storefront (`/store/[sellerId]`): inherits the public Home/Marketplace floating navbar and footer (never the Seller Hub sidebar). Displays a full-width storefront identity hero (saved banner, logo or initials, storefront name, `Verified UMS Student` badge, faculty, Open/Closed status, bio, pickup/business info, rating, completed orders, campus, and buyer-only `Report Seller` / `Block Seller` actions), a compact 4-tile summary strip (actual non-overlapping counts), interactive section tabs (`Products`, `Services`, `Free Items`, `Reviews`), and a 65/35 two-column layout when `Products` is active (Marketplace-style product cards with real thumbnails, variation price ranges, and authoritative availability on the left; compact `Services`, `Community Free Items`, and `Verified Reviews` previews on the right — expanding full-width without duplication when another tab is selected).

All eleven images are concept mockups. Use the real Buy-U logo, actual listing photos, prices, counts, categories and supported actions. Do not reproduce fabricated claims (e.g. thousands of listings), fake cart counts, sample ratings, irrelevant filters or inconsistent selection states. Do not use a screenshot as a flattened production UI. Build real, accessible components. The original Hollis catalogue by UITOP and Apple-inspired minimalism are secondary design influences; the approved Buy-U mockups take priority.

## 3. Design principles

1. **Soft, not ornamental.** Rounded white surfaces, restrained tints and gentle elevation; avoid decorative effects that interfere with content.
2. **Product-first.** Real student photography, readable titles, prominent RM prices and honest availability. Do not require uniform studio photos.
3. **Community-first.** Make campus collection, student sellers, services and free-item sharing easy to discover. Avoid mass-retail sales pressure.
4. **Hierarchy through typography.** Use size, weight, alignment and spacing, not italic headline treatments or angled colour strips.
5. **One visual system.** Reuse tokens, icons, controls, status semantics and listing cards throughout. Public pages can be spacious; operational dashboards should be compact.
6. **Trust by clarity.** Explicit payment states, fees, deadlines, refunds and eligibility. Never disguise a financial state with an ambiguous success label.
7. **Progressive disclosure.** Show essentials first; detailed information, filters and secondary actions are accessible without creating clutter.
8. **Mobile is a first-class experience.** Real touch targets, no clipped content, no page-level horizontal scrolling, and no hover-only interactions.

## 4. Brand and design tokens

### 4.1 Locked palette

| Token | Hex | Usage |
|---|---|---|
| `brand-purple` | `#4E2A84` | Primary action, active category, selected navigation, brand emphasis |
| `brand-purple-dark` | `#381C63` | Hover/pressed, strong purple text |
| `brand-teal` | `#00A3A6` | Secondary brand accent, food/community emphasis |
| `brand-teal-dark` | `#008386` | Darker teal accents; check contrast for small text |
| `brand-blue` | `#1D70B8` | Service and informational accents |
| `brand-blue-dark` | `#14538A` | Strong blue text/hover |
| `paper` | `#F7F7F9` | Default page canvas |
| `card` | `#FFFFFF` | Cards, filter panels, forms, dashboard surfaces |
| `ink` | `#14121A` | Headings, primary text, prices |
| `ink-secondary` | `#4A4656` | Supporting text |
| `border` | `#E2E0EB` | Subtle boundaries and separators |

Preserve existing logo assets and brand colours exactly. Do not replace them with the approximated purple values or logo in a generated image.

### 4.2 Supporting surfaces and semantic colours

| Token | Hex | Usage |
|---|---|---|
| `surface-muted` | `#F0EEF3` | Search, input backgrounds, low-emphasis panels |
| `surface-purple` | `#EDE5F6` | Active nav tint, pre-loved/brand accents |
| `surface-teal` | `#DDF5F2` | Food/community tint |
| `surface-blue` | `#E4F0FC` | Services/information tint |
| `success` / `success-soft` | `#027A48` / `#ECFDF3` | Verified success, paid out, available, confirmed |
| `warning` / `warning-soft` | `#B54708` / `#FEF3E6` | Pending review, reserve, expiry warning |
| `danger` / `danger-soft` | `#B42318` / `#FEF2F2` | Errors, frozen/disputed, destructive actions |

These tints are approved implementation defaults derived from the visual direction; they do not replace brand colours. A warm near-white hero art background may blend into the canvas, but do not introduce a global gradient theme. Use dark teal or semantic success text on light teal, not bright teal for small white-on-teal text. Verify WCAG contrast on the actual rendered combinations. Do not rely on colour alone to communicate state.

### 4.3 Typography — Geist Sans

Use Geist Sans as the default font for the entire application, including body, headings, forms, tables and financial views. Keep a system sans fallback. Use the existing Next.js font-loading mechanism (`next/font` where appropriate). Geist is the specified implementation font, not a claim that the generated mockups use that exact typeface. Remove Fraunces as a default display font and retire Plus Jakarta Sans as the default UI font in the new system. Do not introduce unrelated fonts.

| Role | Desktop size / line-height | Weight | Mobile guidance |
|---|---|---|---|
| Hero display | 48–56 / 1.05–1.12 | 700–800 | 32–40px, wrap naturally |
| Public page title | 32–36 / 1.15 | 700 | 26–32px |
| Dashboard page title | 28–32 / 1.2 | 650–700 | 24–28px |
| Section heading | 22–26 / 1.25 | 600–700 | 20–22px |
| Card/section label | 15–16 / 1.4 | 600 | 14–16px |
| Listing title | 15–16 / 1.35 | 600 | 14–15px |
| Listing price | 16–18 / 1.25 | 700 | 16px |
| KPI figure | 28–32 / 1.15 | 650–700 | 24–28px |
| Body / forms | 14–16 / 1.5 | 400 | 14–16px |
| Navigation / controls | 14–15 / 1.4 | 500–600 | 14px |
| Supporting text | 12–13 / 1.45 | 400–500 | ≥12px for nonessential metadata |
| Badge / eyebrow | 11–12 / 1.35 | 500–600 | ≥11px; never for essential instructions |

Large display type: letter spacing approximately `-0.035em`; page titles `-0.025em`; normal body near default. Uppercase tracked eyebrows are allowed sparingly for public hero context, not every card label. Use `font-variant-numeric: tabular-nums` for prices, stock, analytics and financial tables. Right-align numeric table cells. Do not use italic display headings, clipped text panels, ALL CAPS paragraphs or tiny low-contrast body text.

### 4.4 Spacing, shape, elevation and motion

| Token/element | Standard |
|---|---|
| Spacing scale | 4, 8, 12, 16, 20, 24, 32, 40, 48, 64px |
| Desktop page gutter | 24–40px, fluid |
| Mobile page gutter | 16px |
| Public content max width | 1600px centered; avoid excessively narrow layout |
| Public nav | 64–72px high; 16–24px inset on desktop |
| Catalogue filter column | 240–260px, not compressed to fit too many cards |
| Grid gap | 12–16px catalogue; 16–24px general |
| Section spacing | 24–48px |
| Listing card inset | 8–12px |
| Public card radius | 18–20px |
| Listing image radius | 14–16px |
| Filter/hero panel radius | 20–24px |
| Dashboard card radius | 10–12px |
| Buttons / inputs | 10–12px radius; 44–48px normal height |
| Compact dashboard controls | 36–40px desktop, larger touch area on mobile |
| Pill radius | 9999px, only where useful (search, compact badge, selected public nav) |
| Icons | Existing Lucide outline library; 18–24px normally, 16px compact |
| Focus ring | 2px solid brand purple + visible offset |
| Card shadow | `0 2px 8px rgba(20,18,26,0.04)` |
| Elevated surface | `0 8px 24px rgba(20,18,26,0.06)` |
| Hover / press | 150–200ms, subtle; no layout shift |

Prefer borders or very soft shadows, not both at high intensity. Public cards can have slightly more depth than dashboard cards. Use a single consistent easing family (e.g. ease-out), and disable nonessential motion with `prefers-reduced-motion`. Avoid dramatic transforms, looping animation, glow, heavy blur, excessive glassmorphism or gratuitous gradients.

### 4.5 CSS foundation (illustrative token mapping)

Integrate into the existing Tailwind v4 `globals.css` and font setup; inspect the entire source before modifying. Do not duplicate conflicting theme definitions or replace unrelated styles blindly.

```css
:root {
  color-scheme: light;
  --bu-purple: #4e2a84;
  --bu-purple-dark: #381c63;
  --bu-teal: #00a3a6;
  --bu-teal-dark: #008386;
  --bu-blue: #1d70b8;
  --bu-blue-dark: #14538a;
  --bu-paper: #f7f7f9;
  --bu-card: #ffffff;
  --bu-ink: #14121a;
  --bu-ink-secondary: #4a4656;
  --bu-border: #e2e0eb;
  --bu-muted: #f0eef3;
  --bu-purple-soft: #ede5f6;
  --bu-teal-soft: #ddf5f2;
  --bu-blue-soft: #e4f0fc;
  --bu-success: #027a48;
  --bu-success-soft: #ecfdf3;
  --bu-warning: #b54708;
  --bu-warning-soft: #fef3e6;
  --bu-danger: #b42318;
  --bu-danger-soft: #fef2f2;
  --bu-radius-card: 20px;
  --bu-radius-image: 16px;
  --bu-radius-control: 12px;
  --bu-radius-dashboard: 12px;
  --bu-shadow-card: 0 2px 8px rgba(20,18,26,.04);
  --bu-shadow-raised: 0 8px 24px rgba(20,18,26,.06);
}
/* Map to existing Tailwind semantic tokens, retaining backwards compatibility
   during the phased migration. Geist is supplied by the root font loader. */
.tabular-price { font-variant-numeric: tabular-nums; }
:focus-visible { outline: 2px solid var(--bu-purple); outline-offset: 3px; }
@media (prefers-reduced-motion: reduce) {
  *, *::before, *::after { scroll-behavior: auto !important; }
  /* Disable nonessential component animations/transitions in their definitions. */
}
```

## 5. Shared component contracts

| Component | Visual and behavioural contract |
|---|---|
| Primary button | Solid purple, white text, clear verb, one primary action per context |
| Secondary button | White or muted surface, neutral/brand text, subtle border |
| Tertiary action | Text or outline icon; accessible name and tooltip for icon-only action |
| Destructive action | Danger text/outline; confirmation where irreversible; solid danger only in confirmation |
| Disabled/loading | Real disabled state, clear reason when needed, spinner without width jump; prevent duplicate submission |
| Inputs | Persistent label above; helper text below; clear inline error; placeholder is not a label |
| Search | Rounded muted field, icon, clear action; preserve search state across applicable navigation |
| Select/filter | Real labels and current selection; counts only if calculated; keyboard operable |
| Status | Short text + colour/icon where useful; consistent across pages; not every metadata field needs a badge |
| Modal/drawer | Focus trap, Escape/back, accessible title, clear footer, mobile scroll, return focus; preserve unsaved input when appropriate |
| Toast/feedback | Brief specific feedback, not sole evidence of persistent financial result; accessible live announcements |
| Empty state | Explain what is missing and provide one useful next action; no fake data or fabricated recommendations |
| Skeleton | Match final geometry and reduce layout shift; no placeholder financial numbers interpreted as actual amounts |
| Error state | Explain what failed, retry/recovery where possible; do not leak raw secrets or SQL errors |
| Table | Subtle dividers, 13–14px body, readable row heights, numeric alignment, labelled headers, accessible sorting and row actions |
| Pagination | Show actual range/total where supported; retain filters and sorting; avoid loading unbounded records |
| Chart | Visible scale, units, dates, accessible data alternative, tooltip, no misleading axes; distinguish zero from missing data |
| Image | Real uploaded image; stable aspect ratio, sensible crop, lazy loading, accessible alternative; neutral fallback |

Do not replace an existing component library solely to achieve the style. Reuse existing shared components and centralize variants; create new primitives only where justified. Never simulate working controls with decorative static UI in the implementation.

### Skeleton loading

Use `SkeletonRegion` and `Bone` from `src/components/loading` with the existing card, grid and dashboard geometry. Placeholders use `--bu-muted` with restrained `--bu-purple-soft` accents. A soft opacity pulse runs only when reduced motion is off. Keep placeholders unfocusable and hidden from assistive technology, with one loading announcement per boundary.

Use segment loading files for asynchronous pages and section-level Suspense for homepage catalogue content. The shared headers, authorised sidebars and homepage artwork stay available as soon as their existing data permits. Reuse the loaded layout’s breakpoints and keep existing content available during incremental actions. Successful, empty, error and access states replace the fallback through their existing flows. Financial placeholders contain shapes only.

## 6. Public navigation and layout

### 6.1 Global navigation

Desktop: inset floating white rounded navbar with light elevation; original Buy-U logo, then **Home · Marketplace · Free Items · Seller Hub**. Seller Hub is visible only to eligible students. The separate Services navigation entry is replaced by the Marketplace Services tab; existing direct links/routes remain supported. Search occupies flexible space. Right-side controls: favourites (where supported), cart with actual item count, messaging, notifications with actual unread count, and profile menu. Keep messaging access even though the mockup omits it; do not remove existing member functionality. The active public link is a subtle lavender pill with purple text. No permanent solid purple navigation strip.

At narrower widths, prioritize search, cart and essential navigation. Use an accessible menu for overflow; preserve messaging, notifications and account access. On mobile use a compact header plus an accessible drawer or existing suitable bottom navigation if already supported. Avoid two competing full navigation systems. Do not show seller-only links to staff or unauthorized members. Retain existing auth/guest behaviour.

### 6.2 Home — curated campus discovery

Follow R02, not the old Bori layout and not a copy of the marketplace catalogue.

1. Shared navbar, Home selected.
2. One compact soft lavender campus hero: left-aligned eyebrow, clear title (e.g. “The Campus Marketplace for UMS”), short description, Explore Marketplace and eligible List an Item actions. Right side uses approved campus-inspired artwork in a restrained palette, blending into the panel. Preserve the authentic logo; do not reintroduce angled promo panels. Artwork is decorative, not a fake depiction of an actual UMS building unless verified.
3. Discovery shortcuts: All, Student Business, Pre-loved, Food, Services. White rounded cards, clear icons and concise descriptions. Link to filtered Marketplace states, not independent duplicate catalogue implementations.
4. Curated discovery area: heading such as “Latest on Buy-U” or “Featured on Buy-U” only when the selection mechanism justifies it. Four compact reusable listing cards beside a larger marketplace discovery panel at wide screens. If no curation exists, use a truthful latest-listings heading. The discovery panel uses purple/soft brand art and a clear Marketplace action; avoid an invented listing count.
5. Lower community entry points: Start Your Student Business (eligible accounts) and Give or Take for Free (according to actual free-item workflow). Use soft teal/purple tints. Retain student services access through category shortcuts and relevant listings.
6. Optional additional existing content only if relevant and supported by actual data; avoid generic newsletter forms, discount carousels, fake testimonials or repeated identical hero banners.

On mobile, stack hero text and artwork; shorten decorative art, scroll shortcuts horizontally within their own container, render compact two-column listing cards, then stack discovery/community panels. Keep the page useful with few listings and with empty sections.

Keep the Campus Services and Free Items promotion cards below Latest on Campus and above recommendations for both student and staff accounts. Use matching 22px corners and equal-height cards, side by side from 768px and stacked below. The approved text-free illustrations are `public/images/home/campus-services.webp` (lavender) and `public/images/home/free-items.webp` (mint-teal), both 1600 × 600. Keep each illustration contained and right-aligned with its left edge softly blended into the card. Use real headings, descriptions and accessible links, with a white icon tile and solid purple or dark-teal CTA pill.

### 6.3 Marketplace — full catalogue

Follow R01 closely. Shared navbar, Marketplace selected; compact introductory title and subtle right-side campus art. Hero should consume less vertical space than Home. The full-width category row contains **All | Student Business | Pre-loved | Food | Services** in that order. Selected tab is solid brand purple with white text; remaining tabs are white with restrained shadow. Use consistent Lucide icons. State is single-select. All is default unless a deep link/filter selects another category.

Food is a browsing view, not authorization to alter database listing kinds. Use existing food flags and business rules to distinguish it from other student business products. Prefer mutually exclusive top-level tabs (Student Business non-food, Food food) if consistent with the existing query and taxonomy; validate this mapping before changing filters. All includes all eligible paid listing types once. Free Items remains separate.

Below tabs, use a two-column layout: left filter panel (240–260px); right listing results. The results header shows actual result count, applied filter summary if needed, and sorting dropdown. Align filter and grid top edges. Keep filters sticky only if usable within the viewport; allow independent scroll for long filters if needed. Do not make the entire page scroll horizontally.

**Filter controls:** context-aware categories/subcategories, price range, condition for applicable goods, stock and availability, food-specific modes/cutoff where supported, service modes, collection location, and rating only if there is an actual supported query. Avoid redundant Type checkboxes duplicating the top-level tab; if multi-type filtering is required, define a synchronized model rather than showing conflicting states. Do not add a redundant Campus Only switch when the whole platform is campus-only. The approved mockup's filter examples are visual references, not a requirement to build unsupported filters. Keep tab, filter and sort state consistent with actual results and existing URL/deep-link behaviour. Clear All resets the relevant filters, with clearly defined category behaviour. Never show invented counts or an arbitrary max price that hides valid items. Preserve out-of-stock/closed visibility policy and purchase restrictions.

**Grid:** consistent card geometry, five columns on wide desktop where each card remains readable, four/three on standard desktop, two/three on tablet, two on most phones. Grid count is determined by usable width, not forced at all viewport sizes. Use a responsive CSS grid with a sensible desktop minimum width around 180–210px. Loading, empty results and failed queries have dedicated states. Do not populate mock items to fill empty grid space.

### 6.4 Listing card — canonical reusable component

Use the same card on Home, Marketplace and public storefront where appropriate. White soft surface, rounded outer corners, 8–12px inset, large near-square photo (consistent ratio, object-fit cover unless containment is needed for readability), favourite icon in a contrasting circular control at top-right of image. Below: title (up to two lines), category/type and compact collection/service metadata where useful, prominent RM price, meaningful availability/condition, circular purple contextual action in bottom-right. Align the bottom rows across cards. Secondary seller identity, rating and location should remain accessible when meaningful; avoid misleading product-versus-shop rating labels. Do not overlay the price on a photo or put all metadata in pills. Use a proper accessible name for the plus/cart action, not just “+”.

The card links to listing details; nested actions must not trigger that navigation. Use actual seller photos, variant-aware prices, truthful stock and legitimate ratings. Preserve seller-uploaded image aspect variability; use a neutral fallback and do not generate replacements. Display pre-order cutoff when necessary, and meaningful status for unavailable listings. A product requiring options must open the existing selection flow before cart addition. Quick-add for straightforward goods must use existing validation. Services use their supported request/purchase flow rather than blindly adding to cart. Pre-loved offers remain available where eligible. Own listings and staff/guest restrictions follow existing rules. Never expose a purchase action for unavailable or ineligible items. Preserve existing review eligibility and verified rating definitions.

### 6.5 Public landing — cinematic editorial hero

Applies to the signed-out landing page only. Start the hero at the top of the viewport and give it a minimum height of `100dvh` with a `100vh` fallback. Let it grow when copy needs more space. Overlay the floating navigation and place Our Story below the hero.

Use the approved sunset campus artwork with landscape and portrait compositions and subject-safe tablet crops. Fill the hero with `object-fit: cover`. Keep the mascot’s face, ears and phone clear of the copy. Place the copy on the left for landscape and above the mascot for portrait. Use a restrained warm overlay where the artwork needs more contrast.

Use Geist Sans throughout, with a bold neutral headline and a smaller, bold purple supporting headline. Keep the tracked eyebrow, official logo and existing links. Use a bottom-centred scroll link to Our Story, respect safe areas and reduced motion, and leave the artwork still. Serve only the matching hero image at high priority with AVIF and WebP alternatives.

### 6.6 Public landing — refined mid-page sections

Applies to the four mid-page sections on the signed-out landing page (`More Than a Marketplace`, `A Glimpse Inside Buy-U`, `Campus Handover Only`, and `Transparent Platform Fees`) while leaving the hero, navigation, Our Story, How Buy-U Works steps, FAQ, footer, and section ordering unchanged:

- **More Than a Marketplace (`benefits`)**: Soft ivory surface (`#FCFBF8`) with `1px solid #E2E0EB`, `24px` outer radius, restrained CSS radial pastel washes (`#EEF6FB` / `#F3EEFB`, `pointer-events: none; z-index: -1`), aligned 25/75 desktop grid (`min-width: 1200px`), frost-lilac pill eyebrow (`#F3EEFB`), brand-purple emphasis on `"by students."`, and four equal-height white feature cards (`18px` radius, `44px × 44px` pastel icon tiles).
- **A Glimpse Inside Buy-U (`discover`)**: Near-white frost-lilac surface (`#FAF8FD`) with `1px solid #E6E0F2`, `24px` outer radius, restrained CSS radial pastel washes, aligned 25/75 desktop grid (`min-width: 1200px`), brand-purple emphasis on `"closer than you"`, and four white marketplace preview cards (`18px` radius, `4:3` contained real listing image, category pill, 2-line title, tabular RM price). Skeleton fallback matches the category-pill + 4:3 card geometry.
- **Campus Handover Only & Transparent Platform Fees (`platformInfo`)**: Side-by-side white cards (`#FFFFFF`, `1px solid #E2E0EB`, `24px` radius, `11:13` desktop split, stacked below `960px`) with subtle CSS pastel corner curves (`#F3EEFB` top-right / `#EAF7F4` bottom-right for handover; `#F3EEFB` / `#FCF7EE` for fees). `Campus handover only.` displays a `#EEF6FB` `MapPin` icon tile, `"Collect physical purchases directly on campus."`, a compact `#F6F3FC` `Safe pickup tips` panel (`ShieldCheck` + 3 tips with `MapPin`, `Package`, `Lock` in `#ECE5FA` icon tiles), divider, and `CheckCircle2` `"No shipping or courier delivery."` row. `Transparent platform fees` displays a `#F3EEFB` `CreditCard` icon tile, two equal fee tiles (`Buyers` `RM1` `"Per FPX checkout"` in `#F3EEFB`; `Sellers` `2%` `"On applicable sales"` in `#EEF6FB`; stacked below `421px`), divider, and `Info` `"ToyyibPay sandbox for testing."` disclosure.

## 7. Remaining public and member screens

These are design contracts for implementation, not approved independent visual mockups. Maintain shared navigation, typography, surfaces and card vocabulary.

| Screen | Layout and priorities |
|---|---|
| Listing detail | Desktop gallery + purchase panel; title, price, type, condition, stock/variants, collection or service mode, seller trust, description, reviews. Clear primary action and secondary message/offer actions. Mobile gallery above content, accessible purchase controls; do not obscure terms. |
| Food detail | Distinguish packaged/ready food and pre-order; show actual cutoff, collection date/window, stock and required notices. No purchase past cutoff or when unavailable. |
| Service detail | Prominent scope, price, mode, requirements, fulfilment process and supported purchase/request flow. No product-style stock or pickup PIN when inapplicable. |
| Free Items | Rounded `rounded-3xl` hero banner seated cleanly below the floating navbar inside `max-w-[1320px]` (`lg:min-h-[380px]`) over dark purple-to-indigo artwork (`public/images/free-items/hero-free-items.webp`, yellow and purple decorative waves, donation box on left, original Buy-U mascot on right, `object-cover object-center`, mobile-only radial readability wash) with live HTML content (`UMSKAL CAMPUS SHARING`, `Campus Free Items`, `"Share what you have. Take what you need."`, `max-w-[520px]` pill search, and icon-paired supporting items). In `Browse Free Items`, display a pale-yellow availability disclaimer (`#FFFBEA` background, `#F5D66B` border, purple `Megaphone` icon in soft yellow circle, vertical divider, bold first two sentences) inside the left listing column above the grid. Community noticeboard below, separate from paid catalogue. Show actual location, status, expiry and contribution actions according to current rules. Do not introduce a paid cart or unapproved claims workflow. Availability notification — enables eligible university members to notify the donor when no donated items remain, while retaining donor control over post availability. |
| Public storefront | Seller identity, real logo/banner, description, business/pickup information, rating, availability and reusable listing grid; no private student or payout details. |
| Cart | Group by existing seller and fulfilment rules, item thumbnails, selected options, quantities, price and availability; preserve partial selection and validation; clear summary and checkout action. When the cart contains at least one physical item (pre-loved, student business, Packaged Food, Pre-order Food), display the informational `Campus handover only` notice (`#FFFBEA` background, `#F5D66B` border, `#FDE68A` badge with `#4E2A84` `MapPin`, vertical divider) directly above `Select all available` in the left column; hide for service-only or empty carts. |
| Checkout | Focused two-column order summary and details on desktop; mobile single column. Show actual subtotal, FPX fee and total, collection schedules and payment state. Preserve unified/multi-seller checkout logic. No fake shipping or discounts. |
| Payment result | Clear verified success, pending, failure or expiry states; link to order history, no success claim based only on redirect. Sandbox messaging where required. |
| My Orders | Clean filters/status groups, compact desktop list and mobile cards. Detail retains item snapshots, order timeline, pickup PIN or service confirmation when eligible, dispute/refund history and support actions. For paid/handed-over buyer physical-item orders (not completed, cancelled, disputed/blocked, fully refunded, or service-only), display the informational `Before confirming collection` lavender reminder (`#F0EDF7`, purple `ShieldCheck` + `Check` list + divider + support note) before PIN reveal or receipt confirmation. |
| Favourites | Reusable listing grid with truthful unavailable states and remove action; empty state links to Marketplace. |
| Messaging / offers | Desktop conversation list + message panel, mobile single-pane navigation, clear context attachment and message state; preserve existing bargaining constraints and privacy. |
| Notifications | Group readable events by time, unread indicators and real deep links; preserve read-state and access restrictions. |
| Account settings | Simple section navigation, consistent forms for profile, preferences, security and other existing settings; sensitive actions clearly separated. |
| Login / verification | Calm focused form, authentic brand, role/email requirements, clear validation and recovery; no decorative complexity. |
| Error / forbidden / not found | Friendly but precise explanation, safe navigation, no sensitive implementation details. |

## 8. Seller Hub — Soft Contemporary Workspace (R03)

### 8.1 Shared dashboard shell

Replace the public horizontal navbar, public footer, repeated Seller Hub horizontal pill navigation and inconsistent page widths with one dedicated full-height Seller Hub workspace layout (covering `/seller/*`, plus eligible `/sell` and Edit Listing routes). Same Geist Sans font, locked brand colours and semantic tokens as the public marketplace, adapted for operational efficiency and financial trust. No campus hero, giant marketing text, legacy italic headings, angled colour backgrounds or decorative cards in financial screens.

- **Floating desktop sidebar (`240–260px`):** White softly rounded floating panel (`20–24px` radius) with subtle diffused shadow and restrained border (`#E2E0EB`), official Buy-U logo + `Seller Hub` label and subtle separator. Compact `40–44px` navigation rows with Lucide outline icons; active navigation item uses official solid brand purple (`#4E2A84`) with white text and icon (matching R03). Dynamic actionable count badge on `Orders` (matching effective In Progress orders). Internal scrolling at shorter viewport heights; accessible mobile drawer on tablet/mobile.
- **Navigation order:**
  - **Seller Workspace:** `1. Overview`, `2. Listings`, `3. Orders`, `4. Analytics`, `5. Disputes`, `6. Reviews`, `7. Withdrawals`, `8. Bank Account`, `9. Storefront`.
  - **Explore Buy-U (same browser tab):** `Home`, `Marketplace`, `Free Items` — preserving normal buyer browsing/purchasing without a separate account or mode switch.
  - **Bottom action panel:** Soft purple (`#EDE5F6`) `Grow your business` panel with primary `+ Create Listing` button wired to `/sell`.
- **Workspace top header (`64–72px`):** Left side shows page title (`28–32px`, weight 700, e.g. `Business overview`) and supporting description (`Manage your campus business at a glance.`). Right side preserves global buyer/member utilities (`Favourites`, `Cart` with dynamic count, `Messages`, `Notifications` with dynamic unread count, and `Profile` avatar dropdown) as circular white icon controls with soft elevation.
- **Main canvas & layout tokens:** `#F7F7F9` paper background, `16–24px` desktop outer padding, `16–20px` dashboard card radius (superseding the earlier `10–12px` recommendation), `16–24px` card padding, `12–16px` card gaps. Wide desktop uses a ~70/30 modular grid: left main column holds 4 KPI cards across the top (solid brand-purple `Net sales` card + 3 white KPI cards), full-width `Sales performance` chart, and side-by-side `Recent orders` + `Top listings`; right supporting column holds `Earnings breakdown` donut, `Needs attention`, and `Customer reviews`.
- **Date-range & balance separation:** `Net sales`, `Sales performance` and `Top listings` synchronize with the selected reporting period (`Last 7 days`, `Last 30 days`, `All time` in MYT). `Available balance`, `Earnings breakdown`, `Orders in progress`, `Published listings`, `Needs attention`, `Recent orders` and `Customer reviews` remain independent of the sales date filter.

### 8.2 Seller pages

| Page | Required design |
|---|---|
| Overview | Business summary: net sales for selected period, available earnings, orders requiring action, open disputes, listing summary. Clear chart and recent orders. Make protection reserve, pending and frozen separate balances where shown; financial balances are not date-filtered sales. Move full listing table into Listings. |
| Listings | Follow R04: four shortcut KPI cards (`Total listings`, `Published listings`, `Drafts`, `Out of stock`), five type tabs (`All Listings`, `Student Business`, `Pre-loved`, `Food`, `Services`), search + status + specific category + sort toolbar, 7-column table (`Listing`, exact specific `Category` lavender pill, `Price (RM)`, `Stock`, effective `Status`, MYT `Updated`, compact 3-dot `Actions` menu), and 10-per-page pagination. Preserve create/edit/delete/close-preorder and variation rules; route `Manage Stock` to `/sell/[id]` until SH11. |
| Create/Edit Listing | Sectioned form with relevant conditional fields, photo management, variation/stock controls, collection/service details, validation and preview where supported. Clearly show fields locked by existing business rules. Do not change inventory or validation semantics. |
| Orders | Follow R05 & R06: omit duplicate summary KPI cards; six status tabs (`All`, `Awaiting Payment`, `In Progress`, `Completed`, `Refund & Dispute`, `Cancelled`), search + `All Types / Products / Services` + sort toolbar, compact 7-column table (`Order`, `Customer`, `Items`, `Type`, `Amount (RM)`, `Status`, 3-dot `Actions`) with 10-per-page pagination and URL filter persistence. Order Details uses a 65/35 two-column layout: horizontal `Order Progress`, `Purchased Items`, consolidated `Collection Details` / `Service Details`, conditional `Refund & Dispute` and `Verified Purchase Reviews` on left; dedicated `Order Actions`, `Payment & Earnings` (with commission reversal & refund adjustments), and conditional `Buyer Protection` on right. |
| Analytics | Follow R07: reporting period pills (`Last 7 Days`, `Last 30 Days`, `Last 90 Days`, `This Month`, `All Time`, `Custom` popover) + outlined `Export CSV`; 4 primary KPI cards (`Net Sales`, `Verified Paid Orders` with completed cohort context, `Physical Units Purchased`, `Average Order Value`); 65/35 `Net Sales Trend (MYT)` + `Revenue Breakdown`; 3 supporting cards (`Listing Engagement`, `Service Performance`, `Top-performing Listings`); and full-width searchable/filterable/sortable/paginated `Listing Performance` table with real thumbnails and linked titles (plain text for deleted listings). Preserve all SH05-A formulas, MYT boundaries, and CSV parity; keep review management on `/seller/reviews`. |
| Reviews | Rating summary, actual review count, listing/service context and existing seller reply functionality. Preserve anonymity, moderation and eligibility; do not expose private identities. |
| Disputes | Follow R08: four interactive status summary cards (`All Disputes`, `Open`, `Under Review`, `Resolved`), 36/64 desktop split-panel (mobile list-to-detail) with search, Reporter filter, sort, 6-per-page case list, `?case=<id>` / `#dispute-<id>` deep-links, direct `View Order Details`, 3 internal tabs (`Case Details`, `Financial Summary`, `Evidence`), authoritative SH06-A payment/refund breakdown, 3-step timeline separate from refund execution, private authorized evidence previews, and conditional seller response form. No admin controls and no physical-return controls. |
| Withdrawals | Available balance most prominent, separate pending/protection/frozen/processing/paid-out categories, next release time, withdrawal form and history. Show simulation, actual eligibility and minimum/fee from current configuration. No real transfer implication. |
| Bank Account | Follow R10: 60/40 two-column layout with primary `Registered Payout Account` card (explicit Active, Empty, Deactivated, Re-registration Required, and Unavailable states; on-demand Register/Replace modal dialog; never prefill account numbers), compact `Account Management` card with deactivation confirmation dialog, `Security & Privacy` card clarifying internal format validation, and `Seller Withdrawals` shortcut. No standalone FYP Simulation card; keep simulation disclosure inside the save/replace form. |
| Storefront | Follow R11-A & R11-B: 55/45 Seller Hub editor (`Storefront Identity`, `Brand Appearance` with reusable 1:1/4:1 Canvas image adjustment dialog, `Availability` switch, `Save Storefront`) paired with live `Public Storefront Preview` (shared identity presentation, up to 3 representative listings, `View Storefront` link, concise privacy note); buyer-facing `/store/[sellerId]` uses the public navbar/footer, full-width hero, compact 4-tile summary, and `Products / Services / Free Items / Reviews` tabs with 65/35 layout and real Marketplace-style listing cards. |

### 8.3 Metric correctness and label follow-up

The prior examiner.seller audit verified core sales/earnings arithmetic and identified analytics issues. Treat the following as a separate, targeted correctness workstream, not permission to rewrite finance logic:

- Distinct order counting: multiple variation lines in one order must not inflate Orders / Viewer. Count distinct order IDs per listing; explicitly define the denominator and attribution window. Previous test example: Hawas Fragrances 1.00, Oversized Cotton T-Shirt 3.00 rather than 2.00 and 4.00.
- Separate gross verified orders from non-fully-refunded orders; label them consistently. Do not confuse verified, completed and retained orders.
- Gross verified units include fully refunded units if defined that way; label accordingly. Separate physical units and service purchases if presenting units sold. Do not infer quantities from order-level partial refunds.
- Define Average Order Value explicitly (e.g. net sales divided by verified orders if keeping current formula). Do not silently change denominators.
- If service metrics count paid/completed service orders, do not label them requests. Verify actual sources before displaying.
- Published is a publication status, not purchasability. Display effective sold-out and closed-preorder status consistently; avoid “Published Live” if not actually live.
- Show conversion sample size (e.g. 1 of 1) and distinguish distinct viewers, purchasers and orders. Do not interpret tiny test samples as strong business insights.
- Use MYT for reporting dates, correct date boundaries and clearly state whether refunded revenue is allocated to original sales dates. Preserve actual refund allocation rules.
- Reconcile net sales, commission, net earnings and all balance categories. Do not add a new 72-hour hold or ignore historical protection deadlines.

Previous snapshot (QA only, not a production constant): gross RM652, refunds RM99, net sales RM553, adjusted commission RM11.06, net earnings RM541.94; available RM25.48 + pending RM424.34 + reserve RM77.42 + frozen RM14.70 = RM541.94. Re-query current data when verifying the UI; these figures can change. Fix only confirmed metric issues and obtain approval before changing definitions or backend rules.

## 9. Admin Portal — operational workspace

Use the Soft Contemporary Workspace foundation with a dedicated Admin Console shell and authorized entry (`/admin/login` stays outside the authenticated shell). Admin is not a seller navigation mode. Do not expose admin routes, financial data or privileged controls to ordinary members.

### Approved Admin Console Visual Conventions (Phase AC01)

- **Approved Reference:** `docs/design/references/admin-dashboard-approved.png`
- **Dedicated Admin Sidebar (Admin-Specific Variation):** Deep purple sidebar (`#381C63` to `#4E2A84` gradient, `252px` desktop width, drawer on tablet/mobile) with Buy-U logo/wordmark, `Admin Console` subtitle, white Geist Sans labels, Lucide outline icons, grouped sections (`OVERVIEW`, `MARKETPLACE`, `TRUST & SAFETY`, `FINANCIAL MANAGEMENT`, `ADMINISTRATION`), real attention badges (hidden when zero; unavailable distinguished from zero), and pinned `Sign Out` returning to `/admin/login`. This deep purple sidebar is an intentional Admin Console convention that visually differentiates platform governance from Seller Hub's white floating sidebar without altering marketplace or Seller Hub styling.
- **Compact White Top Header:** Breadcrumb (`Admin / <Module>`), live unread notification bell reusing the shared Notification Centre, and administrator profile menu (`System Administrator` label, no raw SQL identifiers or credentials).
- **Content Canvas & Cards:** Soft neutral `#F7F7F9` canvas with subtle lavender top tint, `16px–20px` white rounded cards (`#E2E0EB` borders), tabular numerals for metrics/RM values, upright Geist Sans headings (no italic serif headings or Bori-style sharp frames), and explicit confirmation modals for consequential actions.

Group the sidebar according to actual existing modules, for example: Overview; Members; Listings / Taxonomy; Reports / Moderation; Disputes; Financials / Refunds / Withdrawals; Audit / Settings. Do not invent sections or capabilities simply to complete the navigation. Confirm the current route inventory first. Keep admin actions visually distinct from public and seller actions.

| Area | Design contract |
|---|---|
| Overview | Platform-level metrics, actual date scope and operational queues. Prioritize tasks needing admin action; no fabricated live graphs. |
| Rewards | Refined R-UI02 & R-UI03 workspace: `Rewards` header with `"Manage reward points and coupon campaigns."` subtitle and `Create campaign` CTA; compact read-only horizontal `System status` row (`Points earning`, `Coupon issuance`, `Discounted checkout` `On`/`Off`); 4 overview KPI cards (`Coupons issued`, `Outstanding commitment`, `Actual coupon cost`, `Uncommitted budget`) in 4-column desktop / 2-column mobile grid; and 2 presentation tabs (`Campaigns` default, `Operations`). `Campaigns` renders each campaign as a separated compact card (`CampaignCard`) with icon badge, status pill, coupon type, `Edit campaign` CTA for non-ended statuses, prominent Buy-U purple discount (`RMX.XX OFF`) + min-spend/per-account/points line, 2 side-by-side metric tiles (`Coupons issued` purple bar, `Remaining budget` teal bar), MYT schedule, visible `Outstanding commitment` whenever `> RM0.00`, and an independent collapsed-by-default `"View details"` / `"Hide details"` drawer (`Available`, `Reserved`, `Used`, `Expired`, conditional `Revoked`, `Discount funded`, `Recovered from refunds`, `Actual coupon cost`). `Operations` houses `Financial details` (`Discount funded`, `Recovered from refunds`, `Actual coupon cost`), `Points correction`, `Exceptional replacement coupon`, and conditional `Late-payment coupon reviews` (`"No pending late-payment reviews"` when 0, or amber warning banner + review list when pending). Central `/admin/audit-logs` covers all `admin_audit_logs` Rewards entries. Coupon Editor and user-facing `/rewards` remain unchanged. |
| Student Entrepreneurship | Displays 4 top KPI cards (`Student Business Net Sales`, `Active Business Sellers`, `Active Service Providers`, `Repeat Buyers`) followed by two balanced 50/50 rows where each analytical card answers one question: **Campus Marketplace Activity** (2×2 Bento grid — `Student Business` `#F3EEFB`, `Pre-loved Resale` `#F0F8F7`, `Student Services` `#EEF6FB`, and non-commercial `Free Items` `#F7F5F0` — with overlap note `"Participation categories may include the same student."` and no misleading progress bars or repeated net sales), **Student Business Sales Progress** (SVG donut `#4E2A84` First-time successful sellers, `#589FA5` Returning successful sellers, `#D8D3E1` No completed sales, centre `Business sellers` count, aligned percentage/count legend, hover/focus tooltips, and zero-data empty state), **Student Business Earnings** (`Total Net Sales` `#F3EEFB` before platform commission, side-by-side `Seller Earnings` `#F7F4FB` before withdrawals & `Platform Commission` `#F0F8F7` at 2% applicable rate, dynamic proportional distribution bar, and `Average Earnings per Active Seller`), and **Entrepreneurship by Faculty** (unchanged faculty table). `EntrepreneurshipLoading` skeleton mirrors the 2×2 Bento, doughnut, earnings summary/tiles, and faculty table geometry. |
| Member management | Searchable compact table, role and restriction states, detail and explicit confirmation for sensitive changes. |
| Listing moderation and taxonomy | Actual listing state, reason, category controls and audit history; avoid destructive bulk operations without existing safeguards. |
| Reports | Queue with type, priority, status, submitted time, evidence and assignment where supported; details reveal only authorized data. |
| Disputes | Compact queue and case detail, both-party evidence, timestamps and administrative decision form. Keep the existing Release to Seller, Partial Refund and Full Refund actions. Preserve completion authorization and verified-fulfilment controls where applicable. |
| Financials | Verified transaction summaries, refund and payout histories, actual commission adjustments, failed/uncertain execution state, manual simulated refund actions as implemented. Show gross versus net clearly. No return-related workflow. |
| Audit | Searchable chronological records, action/target/reason/time, safe redaction. Preserve existing access and immutability rules. |

Admin resolution requires a clearly labelled explanation and confirmation of consequential actions. Distinguish approval from execution and execution from provider confirmation. Do not show successful settlement before the server confirms it. Financial execution actions should have clear loading, duplicate prevention and recoverable failure states. Existing late-payment backend protection remains; a dedicated admin late-payment reconciliation interface is deferred for the FYP Sandbox scope, not silently added as part of redesign. Document it as a production-readiness follow-up.

## 10. Financial, fulfilment and trust invariants

This section is a guardrail for UI implementation, not a replacement for the system's functional specification. Verify against the actual current implementation when rendering controls.

- Current environment uses ToyyibPay FPX Sandbox and simulated financial disbursement/refund operations. Preserve existing environment flags, verification and truthful simulation language. Do not imply real money transfers.
- Existing checkout uses RM1 buyer FPX fee per unified checkout and 2% platform commission. Display server-calculated totals and applicable refund rules rather than hardcoded UI arithmetic; do not charge per seller when the checkout fee is unified.
- Respect listing type, variations, available versus reserved stock, food cutoff and purchased pickup windows. Existing stock reservation/expiry and late-payment reconciliation safeguards remain unchanged.
- Keep original product collection and pickup PIN, service delivery/confirmation, and normal buyer protection. Do not expose PIN or private evidence to unauthorized users. Preserve actual stored deadlines (including historical exceptions); do not assume every historical order uses the newest duration.
- Both eligible buyers and sellers can initiate disputes. Report Issue must obey existing eligibility and expiry rules. History remains accessible where permitted even after eligibility ends.
- Release to Seller ends the effective protection hold and releases eligible earnings under the approved settlement policy. Partial/Full Refund remains frozen until successful simulated execution; partial releases adjusted eligible earnings; full leaves zero seller earnings. Preserve historical settlement policy cutoff, additional legitimate financial restrictions and review eligibility.
- **Physical returns in refund workflows are retired.** No Require Physical Return, Mark Item Returned, return waiver/confirmation, Awaiting Return active status, automatic restocking or return-related refund execution gate. Historical audit data remains preserved. Refund execution does not change inventory; sellers manually adjust stock. This does not remove normal purchase handover or pickup.
- Preserve administrative completion and independently verified fulfilment as separate decisions. Do not conflate payment settlement with actual delivery or review eligibility.
- Withdrawal flows, limits, bank validation, allocation, masks, statuses and processing must reflect the current implementation; do not introduce approval or transfer steps merely to match an external dashboard. No banking secrets in screenshots, logs or public UI.
- Use actual authenticated role, existing server-side permission checks, RLS and private attachment storage. A hidden button is not an authorization boundary.

## 11. Responsive layout and accessibility

### 11.1 Responsive defaults

| Viewport | Public catalogue | Dashboard |
|---|---|---|
| 360–639px | 2 cards when readable (1 for very narrow content); 16px gutter; filter drawer; horizontally scrollable category row | Drawer navigation; stacked KPI cards or 2-column where readable; mobile cards/detail views |
| 640–1023px | 2–3 cards; drawer or adaptive filters; compact nav | Collapsed rail/drawer; 2-column metrics; responsive tables |
| 1024–1279px | Sidebar only if space allows; 3–4 cards | 240px sidebar where practical; flexible content |
| 1280–1535px | 240–260px filters + 4–5 cards based on available width | Full sidebar; 3–4 KPI columns where appropriate |
| 1536px+ | 5 columns or more only if consistent with approved reference and readable widths; centered canvas | Full sidebar, controlled main width; no over-stretched data displays |

Breakpoints are recommended implementation defaults, not mandatory fixed columns. Test actual content at 360, 390, 768, 1024, 1280 and 1440px and at 200% browser zoom. Verify an actual iPhone-sized browser where available. Tables may scroll inside a labelled region when necessary; the whole page must not overflow. Sticky headers/footers must not obscure focused fields or content. Keep essential price, deadline and action information visible.

### 11.2 Accessibility acceptance

Target WCAG 2.2 AA as a design goal; do not claim compliance without testing. Ensure at least 4.5:1 contrast for ordinary text and 3:1 for large text and relevant non-text UI boundaries. Prefer 44px touch targets; meet applicable WCAG target-size/spacing requirements even for compact controls. Use semantic landmarks and heading order, labels, actual buttons/links, visible focus, accessible names, keyboard navigation, focus trapping/restoration and live status announcements. Use `aria-current` for nav and appropriate semantics for tabs, disclosure controls and dialogs. Never convey stock, errors or financial status only by colour. Ensure keyboard and screen-reader access to charts through summaries or data tables. Respect reduced motion. Provide understandable error recovery and readable form instructions.

## 12. Content and image direction

- Tone: professional, warm, direct, student-friendly. Use sentence case for ordinary UI copy. Avoid promotional exaggeration and generic sales language.
- Currency: Malaysian Ringgit with consistent `RM` formatting and two decimal places; use tabular numerals. Preserve stored precision and server-side rounding.
- Dates: MYT (Asia/Kuala_Lumpur / UTC+8), readable local dates and explicit deadline labels. Relative time can supplement, not replace, critical exact deadlines.
- Photos: actual seller images remain the primary visual source. Do not fabricate listing photos, reviews, ratings or sellers. Keep existing logo and brand artwork where appropriate; the new campus illustration should complement the brand rather than replace it. Existing mascot may remain in appropriate community/marketing contexts only if deliberately integrated into the new visual language; no mascot clutter in dashboard or checkout.
- Avoid arbitrary use of badges. Distinguish item condition, availability and trust. Use one concise primary message for each state.
- Empty states use useful next steps (Browse Marketplace, Create Listing, Reset Filters, View Orders) only when permitted.

## 13. Explicit design anti-patterns

Do not reintroduce the old Bori angled `clip-path` title treatments, oversized italic headings, default serif display font, horizontal Seller Hub pill nav, unrelated page widths, card-by-card inconsistent colour strips, heavy borders/shadows, overuse of pills, unlabelled charts, huge unused chart space, fake promotions, artificial scarcity, flash-sale timers, generic stock hero banners, uncontrolled gradients, glassmorphism, neon/glow, excessive animation or a cloned external brand identity. Do not make the platform look like a generic mass-retail storefront or a generated SaaS template. Do not sacrifice product discovery, readable data or existing features for minimalism.

## 14. Implementation strategy (for Antigravity)

Use the Ponytail approach: minimum complete change per phase, reuse components and avoid unnecessary dependencies. Keep Next.js App Router, TypeScript, Tailwind v4, Supabase and ToyyibPay architecture. This document does not authorize a rebuild or dependency upgrade. Inspect the real repository before changing code; source paths and current route inventory must be verified, not assumed. Do not copy the mockups as static HTML/image shells or substitute mocked data. Work on a local branch or otherwise preserve an easy rollback; no hosted schema changes or deployments without explicit approval.

| Phase | Deliverables | Gate |
|---|---|---|
| DS-01 | Inspect complete globals.css, root/layout groups, fonts, nav, existing shared components, route inventory and tests. Map old tokens to new tokens, install/use Geist via existing font system, establish shared controls and both layout shells. | Visual comparison of tokens, no regressions in global auth/navigation. |
| DS-02 | Marketplace and Home using R01/R02; canonical listing card; working five-tab browse, left filters, cart/favourites/messaging access. | Compare screenshots with approved references; mobile and real-data checks. |
| DS-03 | Seller Hub shell, Overview, dedicated Listings, Orders and listing/order details. | Consistent sidebar; existing actions work; compare against actual examiner.seller data. |
| DS-04 | Analytics correctness workstream; Analytics, Reviews, Disputes, Withdrawals, Bank Account and Storefront redesign. | Fix confirmed distinct-order bugs, clarify metric definitions with approval, financial regression tests. |
| DS-05 | Product/service/food details, Free Items, public storefront, cart, checkout, payment and member/account pages. | End-to-end browsing/purchase/support regression; no new business rules. |
| DS-06 | Admin Portal visual system and existing modules. | Authorized workflows and financial states verified; no new late-payment management unless explicitly approved. |
| DS-07 | Final consistency, mobile, accessibility, performance, visual QA and production build. | Owner acceptance, no unresolved blocking defects; deployment remains separate. |

Order is a suggested implementation sequence. If the owner chooses Seller Hub first, build shared tokens and the dashboard shell before the public catalogue; do not create divergent design systems. Before redesigning each unapproved major screen, produce a local rendered preview and obtain visual feedback at the phase gate. Finish one group before broad changes to the next. Update DESIGN.md only with explicitly approved decisions.

### 14.1 Agent work contract

For each phase:

1. Read this DESIGN.md and the approved references. Inspect existing code, route usage, actual data sources and relevant tests. List the minimum files/components requiring change.
2. Preserve routes, auth, actions, server validation, RPC signatures and business logic. Separate visual changes from confirmed correctness fixes. Never silently alter database schema, financial definitions or permission policies.
3. Reuse shared component variants and semantic design tokens. Remove obsolete styles only after all usages are migrated safely.
4. Render and inspect real UI at desktop and mobile sizes; use actual existing test accounts/data and appropriate isolated fixtures. Do not fabricate content to satisfy the reference. Check loading/empty/error/disabled states.
5. Run relevant automated tests, TypeScript, production build and diff checks. Report actual commands and results; differentiate static/unit tests, local database tests, hosted checks and real browser acceptance. Do not mark untested flows as passed.
6. Report changed files, before/after screenshots, approved-reference differences, confirmed bugs fixed, remaining risks and manual acceptance steps. Stop at the gate for owner review; no deployment or hosted database mutations without approval.

## 15. Final acceptance register

### Visual consistency

- [ ] R01 Marketplace appearance matches the approved direction, with floating nav, five tabs, desktop filter panel and canonical cards.
- [ ] R02 Home is a distinct curated composition with matching navigation, artwork treatment, typography and cards.
- [ ] Existing logo and all fixed brand hex values are preserved.
- [ ] Geist Sans is consistently loaded, with coherent sizes, weights, spacing and tabular numbers.
- [ ] No old angled title strips, decorative dashboard italics or repeated horizontal seller pills remain in redesigned areas.
- [ ] Seller and admin shells are consistent, role-separated and responsive.
- [ ] All controls and states use reusable visual patterns; no excessive card decoration.

### Data and functionality

- [ ] Navigation, search, category links, filters, sorting, pagination and cart/favourite/message actions work with actual data and permissions.
- [ ] Variations, stock, pre-order and service flows retain server validation and existing rules.
- [ ] Actual prices, ratings, counts and status labels match the current database/definitions; no mock values in production.
- [ ] Seller analytics distinct-order counting and metric labels are verified; finance balances reconcile independently.
- [ ] Normal collection and service confirmation still function, including existing protection and dispute expiry safeguards.
- [ ] Refunds no longer expose physical return actions; inventory remains unchanged by refund execution; financial settlement and withdrawals retain their safeguards.
- [ ] Staff/guest/member/admin restrictions, evidence privacy, public storefront redaction and bank masking are preserved.

### Quality and delivery

- [ ] Mobile and desktop previews checked at representative widths and zoom; no clipped essential content or page overflow.
- [ ] Contrast, keyboard focus, modal/drawer behaviour, touch targets and reduced motion checked.
- [ ] Loading, empty, error, expired, unavailable and successful states checked using relevant fixtures.
- [ ] Relevant regression tests, TypeScript, production build and diff checks passed with evidence.
- [ ] Owner visually accepts each major page; unresolved defects are recorded rather than assumed passed.
- [ ] No unauthorized database changes, real payments or deployment occurred.

## 16. Locked decisions at a glance

| Decision | Final direction |
|---|---|
| Visual identity | Soft Contemporary Commerce |
| Main references | Approved Buy-U Marketplace and revised Home; Hollis / UITOP and Apple as secondary influences |
| Brand colours and logo | Existing, unchanged |
| Font | Geist Sans, one shared family |
| Theme | Light only |
| Public nav | Home, Marketplace, Free Items, Seller Hub (eligible users), search and existing account/cart/message/notification controls |
| Marketplace browse | All, Student Business, Pre-loved, Food, Services |
| Catalogue | Left desktop filters, multi-column image-led rounded cards; mobile filter drawer |
| Home | Curated campus hero and discovery, not a duplicate catalogue |
| Seller/Admin | Professional sidebar workspaces, compact layouts, consistent components |
| Functional scope | Preserve existing business rules; targeted confirmed metric corrections separately |
| Deployment | Local phased implementation and owner acceptance before explicit rollout |

**Design lock:** The approved marketplace and homepage are the visual anchor for future work. Every subsequent screen should look like a member of the same product family, not a separate template. The UI must be beautiful because it is coherent and useful, not because it adds more decoration.

---

## 16. Yubi — Buy-U AI Assistant Mascot & Chatbot System

**Approved Identity**
- **Name**: **Yubi** *(pronounced Yoo-bee)* — Campus marketplace companion.
- **Subtitle**: `Buy-U AI Assistant` | **Tagline**: *Here for U.*
- **Asset**: Single approved flat 2D circular mascot stored at `public/images/yubi/yubi-avatar.jpg` (used unmodified across all three placements; never replaces the Buy-U platform logo).

**Placements & Dimensions**
1. **Floating Launcher**: Compact circular button (`56 × 56px` on desktop, `52 × 52px` on mobile), `fixed bottom-5 right-5 z-40`, subtle `#4E2A84/25` border and shadow, `aria-label="Ask Yubi"` and tooltip `Ask Yubi`. No permanent text label, no looping/bouncing animations, hidden while panel is open, and excluded on auth, admin, checkout, payment return, and messaging routes.
2. **Chatbot Panel**: Floating bottom-right panel (`w-[min(calc(100vw-1.5rem),356px)]`, `h-[min(calc(100dvh-1.5rem),500px)]`), rounded `16px` (`rounded-2xl`), solid `#4E2A84` header (`44 × 44px` circular Yubi avatar, `Yubi` title, `Buy-U AI Assistant` subtitle, Reset/Minimise/Close Lucide icons — no fake "Online" status), white scrollable conversation area, no backdrop dimming or layout shift.
3. **Message Bubbles & Sender Identification**:
   - **Yubi (Assistant)**: Left-aligned, `32 × 32px` circular Yubi avatar, `Yubi` sender label, soft lavender bubble (`#EFEAF8`) with `#1D1D1F` `14px` body text and safe Markdown rendering (bold, lists, short paragraphs, verified internal links only; zero raw Markdown or HTML).
   - **You (User)**: Right-aligned, `You` sender label, white bubble with `#E5E5EA` border and `#1D1D1F` `14px` text, paired with a compact `28 × 28px` circular user icon badge (`#F3EEF9` / `#4E2A84`).
   - **Welcome & Suggestions**: Welcome message (`"Hi! I'm **Yubi**, your campus marketplace companion. How can I help you today?"`) plus at most 3 compact role-adapted suggested question pills (students: *How do I sell?*, *About BU Points*, *Payments & refunds*; staff: *How do I buy?*, *About BU Points*, *Payments & refunds*), hidden once conversation starts.
   - **Composer & Footer**: Rounded pill input (`Ask Yubi about Buy-U...`) + `40 × 40px` circular `#4E2A84` send button, Enter-to-send, Escape-to-minimise with focus restoration, and compact privacy/AI disclaimer footer.
- **Responsive Behaviour**: Tested at `1440px`, `1280px`, `390px`, and `360px` with `100dvh` height constraint for mobile keyboards and `break-words [overflow-wrap:anywhere]` to prevent horizontal overflow.

---

## 17. AI Feature Scope (Two Official Features)

Buy-U retains two official AI capabilities:
1. **AI Listing Description Assistant** (`src/components/ai/AiListingDescriptionAssistant.tsx`) in listing creation/edit forms.
2. **Yubi — Buy-U AI Assistant** (`src/components/ai/BuyUAssistantWidget.tsx`, Section 16).

*Note (5 Dec 2026)*: **AI Business Insights** was removed from the current FYP scope; `/seller/analytics` retains all deterministic Seller Analytics KPIs, charts, product performance tables, and CSV exports without an AI insights card.
