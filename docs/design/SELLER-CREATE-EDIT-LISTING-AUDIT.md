# Buy-U — Create & Edit Listing Full Audit (`/sell` & `/sell/[id]`)

**Date:** 2026-11-28  
**Scope:** Full read-only audit of Create Listing (`/sell`), Edit Listing (`/sell/[id]`), `SellListingForm`, `EditListingForm`, `VariationsInventoryManager`, `VariationPhotoPickerDialog`, `FoodAvailabilityFields`, `ListingCardPreview`, `DeleteListingButton`, `validation.ts`, `listing-edit.ts`, `food.ts`, and `actions.ts` against `DESIGN.md` and the approved R02 Revised `MarketplaceListingCard`.

---

## 1. Executive Summary of Critical Findings

1. **Duplicate Header + Deprecated Nav Inside Seller Hub Shell (`sell/page.tsx`, `sell/[id]/page.tsx`):**
   - `SellerDashboardLayout` / `SellerDashboardHeader` already renders `Create listing` / `Edit listing`, yet both pages render a **second legacy Bori italic `<h1>` (`Create [Listing]` / `Edit [Listing]`)** and deprecated `<SellerNav />` inside `.bori-container`.
2. **Outdated `ListingCardPreview.tsx` (Severe Visual & Parity Mismatch):**
   - Uses old `aspect-[4/3]`, dark-glass `RM 0.00` price overlaid on the photo (which collides with the italic placeholder text), `LIKE NEW` corner pill, `MapPin` location, dual colored pills, `Not rated yet` star, and seller avatar footer — directly contradicting `DESIGN.md` §6.4 and our approved **R02 Revised `MarketplaceListingCard`**.
   - **Must preserve:** The interactive Cover Framing (`Drag to frame`, `Cover Zoom 1.0×–2.5×`, `Reset`) and canvas baking (`1200×900` or matched aspect).
3. **Real Functional & UX Bugs Found in Existing Forms:**
   - **Edit `collectionAreaId` lock missed when variants enabled:** `EditListingForm.tsx:634-648` forgets to disable `collectionAreaId` when `isFood && listing.foodScheduleLocked` (locked only in the non-variant branch at `757-763`).
   - **Create `handleAddPhotos` skips `validateImageFileMeta`:** Invalid MIME types or `> 5 MB` files are previewed in Create and only fail on server submit (`SellListingForm.tsx:231-270`).
   - **Edit `newPhotos` UX gap:** Newly selected photos on Edit cannot be reordered or set as cover until after saving, and `removeNewPhoto` skips the variation-photo assignment warning (`EditListingForm.tsx:315-318`).
   - **Edit duplicate success feedback:** Shows both an inline green `role="status"` banner AND a `Listing Updated!` modal simultaneously (`EditListingForm.tsx:522-538, 1185-1236`).
   - **Edit missing moderation banner:** `removed`/`banned` listings fall through to `"Draft"` in `statusDisplayText` (`EditListingForm.tsx:76-83`) with no visible moderation banner until submit fails.
   - **Stale error copy:** `listing-edit.ts:506` tells sellers to set up their bank account in `"Seller Withdrawals"` instead of `"Bank Account"` (`/seller/bank`).
   - **Raw DB/storage error leakage:** Fallback error handlers (`listing-edit.ts:546`, `actions.ts:436, 749, 979`) append raw error strings.
   - **Accessibility & focus defects:** `focus:outline-none` suppresses `:focus-visible` rings across form inputs; unassociated `<label>` elements in `VariationsInventoryManager.tsx`; success modals and `DeleteListingButton` lack focus trap / Escape-to-close / focus restoration.

---

## 2. Complete Field & Conditional Matrix

| Field (`name`) | Label (Create / Edit) | Type & Limits | Required | Shown For | Edit Locks / Notes |
|---|---|---|---|---|---|
| `listingType` | `1. What are you listing? *` / `Listing Type` | 4 selector cards (`preloved`, `business`, `food`, `service`) | Yes | All | Edit does not lock type or reset `hasVariants` on switch |
| `title` | `Listing Title *` | `text`, `3–120` chars | Yes | All | Edit missing placeholder |
| `categoryId` | `Category *` | `select` (filtered by `kind`/food) | Yes | All | — |
| `priceRm` | `Price (RM) *` | `text` (`decimal`), `RM 2.00 – RM 50,000.00` | Yes | Non-variant | Hidden (`minVariantSen`) when variants enabled |
| `quantity` | `Quantity *` / `Total Quantity` | `number`, `1–999` (Create) / `reserved–999` (Edit) | Yes (non-service) | `preloved`, `business`, `food` (non-variant) | Hidden (`1`) for `service`; hidden sum (`activeVariantTotal`) when variants enabled |
| `collectionAreaId` | `Campus Collection Area *` / `(optional)` | `select` (active areas) | Publish (`!service`); optional (`service`) | All | Locked when `isFood && foodScheduleLocked` (**missing in Edit variant branch**) |
| `condition` | `Item Condition *` | `select` (`New/Unused`, `Like New`, `Good`, `Fair`) | Publish | `preloved`, `business` | Hidden (`""`) for `food`, `service` |
| `description` | `Description *` | `textarea`, `20–3,000` chars | Yes (draft & publish) | All | Controlled in Create; uncontrolled (`defaultValue`) in Edit |
| `availabilityMode` | `Food Availability` (`Packaged Food` / `Pre-order Food`) | 2 radios | Yes | `food` | Disabled if `foodScheduleLocked \|\| (publishedAt && pre_order)` |
| `packagedFoodAcknowledged` | Packaged & shelf-stable confirmation | `checkbox` | Publish (`ready`) | `food` (`ready`) | — |
| `preorderCloseAt`, `collectionDate`, `collectionStart`, `collectionEnd` | `Order cutoff (MYT)`, `Collection date/start/end` | `datetime-local`, `date`, `time`, `time` | Publish (`pre_order`) | `food` (`pre_order`) | `readOnly` when `foodScheduleLocked`; `cutoff < start < end` |
| `hasVariants` + `optionGroupsJson` + `variantsJson` + `variationPhotoGroup` | `Variations & Inventory` (`Enable Variations`, Stage A Setup, Variation Photos, Stage B Pricing/Stock + Bulk Editor) | Max `2` groups, `50` combinations, `0–999` stock each (max `999` combined), `RM 2–50,000` | Optional | `business`, `food` | Locked if `lockedVariantIds.length > 0` or `reservedQuantity > 0` |
| Photos (`photoKeysJson` / `keptPhotoPaths` + `newPhotoKeysJson`) | `Listing Photos (n/10)` | Max `10`, JPG/PNG/WebP, `≤ 5 MB` each; index `0` = Cover | Optional | All | Create has cover zoom/pan + unified drag reorder; Edit splits `keptPhotos` & `newPhotos` |
| `allowOffers` | `Allow price negotiation` | `checkbox` | Optional | `preloved`, `business` | — |
| `rulesAcknowledged` | `I confirm this listing follows UMS campus marketplace rules` | `checkbox` | Publish | All | Controlled in Create; uncontrolled in Edit |

---

## 3. Actions, Confirmations & Feedback States

- **Create (`SellListingForm`):** `Save as Draft` (`intent="draft"`), `Publish Listing` (`intent="published"`). Success opens modal (`Listing Saved!` → `Create Another`, `Edit Listing`, `Seller Hub`).
- **Edit (`EditListingForm`):** 4 top summary KPI tiles (`Current Status`, `Available Stock`, `Reserved Units`, `Public Page`), left danger/lifecycle actions (`Archive Listing` / `Restore to Draft` — no confirmation on archive — + `DeleteListingButton` modal), right save actions (`Save as Draft`, `Save Changes` / `Save & Publish`).
- **Confirmations:** Inline amber confirm when removing a photo assigned to a variation option (`Keep Photo` / `Remove Photo`); modal confirm on permanent delete (`DeleteListingButton`).

---

## 4. Recommended Redesign Direction (Aligned with `DESIGN.md` & Seller Hub)

1. **Remove duplicate headers & legacy `<SellerNav />`:** Let `SellerDashboardLayout` / `SellerDashboardHeader` own the page title (`Create listing` / `Edit listing`), remove all italic Bori slabs and `.bori-container`, and use the locked `#F7F7F9` canvas with clean `20px` white modular cards matching **R11-A (Storefront Editor)** and **R10 (Bank Account)**.
2. **Modular 65/35 Desktop Workspace:**
   - **Left (~65%):** Clean stacked white section cards (`Listing Type & Basics`, `Pricing, Stock & Availability`, `Variations & Inventory` when applicable, `Listing Photos`, `Preferences & Publishing`) with consistent `44px` inputs, visible `:focus-visible` purple rings, and clear inline validation.
   - **Right (~35%, sticky):** Redesigned **`ListingCardPreview`** synced 1:1 with the approved **R02 Revised `MarketplaceListingCard`** (clean `aspect-[1/0.94]` image, top-right heart icon, meaningful availability badge only when needed like `Pre-order` / `Service`, title, `Student Business · Category` subtitle, bold `RM X.XX` / `From RM X.XX` + purple `+` button, zero price-over-photo collision!) — while preserving the interactive **Drag to frame + Cover Zoom + Reset** panel directly underneath.
3. **Fix all audited functional/UX gaps without changing business rules:**
   - Lock `collectionAreaId` in Edit's variant branch when `foodScheduleLocked`.
   - Run `validateImageFileMeta` client-side on Create photo selection.
   - Show a clear moderation banner on Edit for `removed`/`banned` listings.
   - Remove duplicate Edit success banner+modal (use one clean status feedback).
   - Fix stale `"Seller Withdrawals"` copy → `"Bank Account"`.
   - Add Escape/focus-trap accessibility to confirmation/success dialogs and fix unassociated `<label>`s in `VariationsInventoryManager`.
