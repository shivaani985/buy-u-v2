# Phase 10F Campus Food acceptance

With the original Phase 10F migration installed, run the [hardening rollback verifier](sql/phase-10f-hardening.verify.sql) as database owner. Confirm `PHASE_10F_HARDENING_VERIFY_PASSED`, a successful deferred constraint check, and rollback. The hardening verifier targets the schema before F08D. With hardening installed, use the [F08D rollback verifier](sql/phase-f08-refund-inventory-simplification.verify.sql) to check the current refund policy, then apply the [F08D migration](sql/phase-f08-refund-inventory-simplification.sql) before rolling out the matching application.

Packaged Food uses standard stock and requires an explicit seller acknowledgment. A legacy listing without either a valid pre-order schedule or that acknowledgment remains visible where existing visibility rules permit and stays unavailable for purchase until corrected. Acknowledgment records seller classification.

A Pre-order is one event. An active reservation or paid order locks the cutoff, area, and collection window. Manual closure stops new reservations and keeps existing payment deadlines. Paid units consume capacity permanently. Before permanent closure, seller edits may change the remaining capacity if parent and active variant totals agree. Setting stock to zero through a seller edit is temporary unavailability. Paid exhaustion permanently closes the event.

Three existing paid Sandbox transactions returned `billPaymentDate` in `DD-MM-YYYY HH:mm:ss` form without a timezone. ToyyibPay does not document the field's timezone or guarantee it is the payment completion time. Verified payments received after the deadline enter review even while a reservation survives. The verifier uses synthetic dates to confirm review behavior. [ToyyibPay transaction API](https://toyyibpay.com/apireference/)

New food purchases save the item’s collection area. Earlier pre-orders use the collection area saved on their checkout child order. Earlier packaged purchases may lack an exact item area if their order included several collection areas.

| Check | Owner verification |
|---|---|
| FOD01 Packaged | Publish acknowledged packaged food and exercise checkout and independent stock changes in Edit Listing. Reject publishing without acknowledgment. |
| FOD02 Schedule | Publish a fresh food event with a future MYT cutoff and a later collection window. Check invalid and missing values and draft handling. |
| FOD03 Closure | Check time cutoff, permanent manual closure, temporary reservation exhaustion and reopening of available capacity before cutoff after unpaid release, and permanent paid exhaustion. Try editing or reopening closed events. |
| FOD04 Variations | Sell out one variation with another in stock. Check exact selection, price, and image. Test edits while reserved and after all paid capacity is exhausted. |
| FOD05 Discovery | Check home, marketplace, favourites, and direct listing URLs after cutoff or closure. Closed food remains visible in history. |
| FOD06 Cart | Edit an uncommitted event schedule and confirm the new terms in a stale cart. Combine valid and invalid lines, test partial checkout, and race buyers for remaining stock. |
| FOD07 Payment | In Sandbox, combine packaged food, physical products, services and two different pre-order windows. Check child orders, independent PINs, one bill and fee, immutable collection details, duplicate callback handling, and late-payment review with both held and released reservations. |
| FOD08 Security | Exercise ownership, direct API denial, concurrent inventory operations, and no food offers. Check that refunds leave all stock unchanged, sellers can edit eligible package stock separately, and closed pre-orders stay closed. |
| FOD09 Chat | Send a variation reference, a whole-order reference, and a purchased-item reference. Confirm the purchased area, MYT schedule and item details survive listing edits. Confirm unavailable product references hide restricted details. |
| FOD10 Layout | Check seller inputs and errors on desktop and mobile, including open and closed listing states. |

The local rollback verifier covers FOD01–FOD04 and FOD06–FOD09 database behavior. Owner acceptance remains pending for all checks, including marketplace and favourites (FOD05), browser and Sandbox checkout (FOD07), and desktop/mobile usability (FOD10).
