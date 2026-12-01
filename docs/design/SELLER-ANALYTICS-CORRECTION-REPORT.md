# SH05-A Seller Analytics correction report

Accuracy and reliability pass for Seller Analytics, its export and the shared Seller Overview reporting path. The existing Analytics card count, layout, typography, colours, navigation and review placement were preserved. The financial ledger, checkout and payment proof, refund execution, inventory, withdrawals, database schema and hosted records were outside the implementation scope.

## Audit dispositions and formulas

| Audit finding | Disposition | Previous → corrected behaviour |
| --- | --- | --- |
| A. Orders / Viewer | Fixed | Line count ÷ unique recorded viewers → distinct paid order IDs for the listing ÷ unique recorded viewers. A repeat purchase adds one order, and a multi-listing order counts once for each listing. No viewers gives N/A. |
| B. Verified-order count | Already Correct in SH01 Overview | The redesigned Overview already used the analytics cohort. Overview, Analytics and CSV now share seller-scoped data and half-open period handling. The label is **Verified Paid Orders**. Distinct seller order IDs require the existing authoritative payment proof. Full and partial refunds remain in the original paid-date cohort. **Completed Orders** counts current `completed` status within that cohort. |
| C. Units Sold | Fixed | All line quantities → original **Physical Units Purchased**. Service quantities are excluded. Full and partial refunds retain their original physical quantities. Variations aggregate by listing. Service-only rows show N/A. The KPI, ranking, CSV and observations use this definition. |
| D. Average Order Value | Already Correct formula; fixed presentation | The calculation stays rounded net sales in sen ÷ verified paid orders. Fully refunded orders contribute zero net sales and count in the denominator. With no orders, the dashboard shows `—` and the CSV shows N/A. |
| E. Services (Req / Done) | Fixed | Unified service orders plus legacy requests → distinct **Verified Paid Service Orders** and their **Completed Paid Service Orders** subset. The purchased `is_service` or service-mode snapshot determines classification. The seller's current service listing is a fallback only when the purchased flag is absent. |
| Financial labels and refund timing | Fixed labels; already correct accounting | **Gross Verified Sales** sums original subtotals. **Successful Refunds on These Orders** sums successful refund amounts. **Net Sales** subtracts them. **Adjusted Platform Commission** and **Net Seller Earnings (Before Expenses)** use stored amounts less successful reversals and deductions. Successful refunds adjust their original cohort regardless of execution date. Reported earnings stay separate from withdrawals and profit. |
| Period overlap and invalid custom dates | Fixed | Current and prior periods are disjoint and half-open. Rolling ranges use elapsed days. This Month starts at MYT midnight and compares the same elapsed duration. Custom validates real date-only inputs and includes both selected calendar dates. Invalid, incomplete and reversed custom requests get a clear page state and HTTP 400 from export. |
| Trend, peak, zero bars and duplicate titles | Fixed | Missing dates are included. Short windows use daily buckets and long windows use equal-duration multi-week buckets. Overview retains the first partial MYT day of a rolling window. Seller peak shows the actual amount including RM 0.00. Zero seller revenue bars have zero width. Rankings use listing IDs and tooltips identify the date or date span, value and verified paid order count. |
| Loader failure and silent truncation | Fixed | Platform-wide loads → seller-owned listings, paid-date order candidates and visible reviews, with related rows reached through their IDs. Stable ordering and exact row counts detect failed and short pages, missing count, count changes and missing referenced checkouts. No fixed page cap. Analytics shows unavailable and Retry, Overview signals unavailable for reporting, and export returns 503. True zero is a successful empty result. |
| Conversion and engagement interpretation | Fixed labels and evidence; already correct distinct-viewer formula | Shows distinct attributed purchasers / distinct recorded viewers alongside the percent. Only qualifying same-listing signed-in views by purchase time apply. Repeated purchases and variations cannot push the rate above 100%. Recorded views with no orders show 0%. No viewers or orders without a qualifying match show N/A. Favourites are labelled as a current snapshot. Small samples are identified in supporting text. |
| Listing revenue and observations | Fixed | Original purchase price × quantity remains the allocation weight. Remainder ties follow purchased item ID. Missing IDs, missing lines and zero-weight orders contribute explicit unattributed revenue. Same-name listings stay distinct. The ranking includes services as **Highest-Revenue Listings** and labels proportional revenue an estimate. The zero-order observation now checks distinct paid orders and names the selected period. Archived listings retain their identity where available. |
| Current stock and saleability | Deferred | Stock remains a current stored quantity minus reservations. Removing it from the Analytics table or changing its definition to reflect food-event saleability belongs to the later redesign. |
| Review timing and failure | Fixed | Review display dates explicitly use Asia/Kuala_Lumpur. Review read failure has an unavailable state. KPI rating remains all-time and the separate feed keeps its 20-row limit. |
| Review management placement and reply UX | Deferred | The feed and reply controls stay on Analytics for SH05-A. Relocation, reply-flow UX and layout changes require SH05-B. |
| CSV completeness and parity | Fixed | Shares the same seller calculation and range parser. Preset export links pin the page's effective cutoff. The CSV includes time bounds, generation time, corrected metrics and cohort notes. Spreadsheet cell escaping is unchanged. The download reads current data, so a later successful refund can update values in the same period. |
| Live pagination at scale and cross-query concurrency | Unverified | Multi-page, short-page and error handling were exercised with fixtures. Separate Data API requests are not one database transaction. Concurrent changes that leave row counts identical are not proven detectable. |

## Fresh hosted QA reconciliation

Read-only sample of the authorized `examiner.seller` at **28 November 2026, 09:36:03 MYT**. Independent hosted SQL and the corrected local metrics code agreed on **15 fields and all 17 listing engagement rows** for the same rolling 30-day snapshot. Estimated listing allocations plus unattributed revenue totalled RM 553.00, and chart buckets recounted all 21 orders. Unattributed revenue was RM 0.00 in this sample. The prior column uses the audit readings and is provided for comparison.

| Reading | Previous | Corrected QA result |
| --- | ---: | ---: |
| Hawas Fragrances, Orders / Viewer | 2.00 | 1.00 |
| Oversized Cotton T-Shirt, Orders / Viewer | 4.00 | 3.00 |
| Verified paid orders | 21 Analytics / 17 earlier Hub hint | 21 |
| Completed orders | 9 | 9 |
| Physical purchased quantities | 37 mixed units | 35 physical units |
| Paid service orders / completed | 2 / 2 under legacy-labelled counts | 2 / 2 verified paid orders |
| Gross verified sales | RM 652.00 | RM 652.00 |
| Successful refunds on these orders | RM 99.00 | RM 99.00 |
| Net sales | RM 553.00 | RM 553.00 |
| Adjusted platform commission | RM 11.06 | RM 11.06 |
| Net seller earnings before expenses | RM 541.94 | RM 541.94 |
| Average order value | RM 26.33 | RM 26.33 |
| Recorded listing views / current favourites | 24 / 3 | 24 / 3 |
| All-time verified rating / count | 4.67 / 3 | 4.67 / 3 (UI rounds to 4.7) |

## Verification

- **21 tests passed** across the SH05-A, marketplace, service commerce and Overview suites. Coverage includes same-listing variants, multi-listing orders, repeat purchases, refund status, service/legacy overlap, physical quantities, no-order AOV, conversion evidence, boundaries, zero charts, duplicate titles, unattributed revenue, paging and seller isolation. Admin totals, service counting, legacy range behaviour and shared chart defaults passed locally. The seller corrections are opt-in for shared chart rendering.
- Date fixture confirms start inclusion, end exclusion, MYT midnight, a 15-minute first-day monthly comparison, and exclusion of the exact current-period boundary from the previous period. A 7-day series fixture retains the first partial day. CSV tests verify metadata, the shared figures, formula-injection protection and quoting.
- Confirmed the corrected Analytics page in the existing signed-in local Chrome session. Observed **21** verified paid orders, **9** completed, **35** physical units, **RM 553.00** net sales, **RM 26.33** AOV, and both corrected listing ratios. Chrome automation stopped after it could no longer reliably identify the active Windows URL during the download check. Browser download confirmation was unavailable.
- The actual local production export route returned an authenticated CSV attachment against an isolated loopback Auth and Data API fixture. Verified the attachment headers, preset and custom filenames, matching page and CSV values, signed-out 403, invalid custom 400, and failed data 503 with the page showing unavailable and Retry. This check inspected the actual HTTP download bytes. The browser Downloads entry for the hosted-QA session remains unverified.
- TypeScript and `git diff --check` passed. Targeted ESLint reported zero errors and the existing unused `periodServices` warning in Admin metrics. `npm run build` passed in an isolated copy after the shared Windows checkout denied creation of a build output directory.

## Modified files

- [Seller metrics and reporting windows](../../src/lib/analytics/metrics.ts), [scoped data loader](../../src/lib/analytics/seller-data.ts), [report period and CSV mapping](../../src/lib/analytics/seller-report.ts).
- [Analytics page](../../src/app/seller/analytics/page.tsx), [loading state](../../src/app/seller/analytics/loading.tsx), [Analytics component](../../src/components/analytics/SellerAnalyticsClient.tsx), [shared chart rendering](../../src/components/analytics/SimpleCharts.tsx), [CSV route](../../src/app/api/seller/analytics/export/route.ts).
- [Overview reporting adapter](../../src/lib/seller/overview-data.ts), [Overview page](../../src/app/seller/page.tsx), [Overview sales chart](../../src/components/seller/dashboard/SalesPerformanceChart.tsx), [Overview top listings](../../src/components/seller/dashboard/TopListingsPanel.tsx).
- [Focused SH05-A tests](../../scripts/seller-analytics.test.mjs), [existing service regression](../../scripts/service-commerce.test.mjs), and this report.

References: [Pre-redesign audit](./SELLER-ANALYTICS-UI-AUDIT.md), [Supabase JavaScript range reference](https://supabase.com/docs/reference/javascript/range). No hosted writes were performed.
