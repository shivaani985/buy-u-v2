# FOD07 dispute settlement

For decisions recorded after the FOD07 migration, both reporter roles and all paid listing types share these rules.

| Admin decision | When the hold ends | Seller earnings |
| --- | --- | --- |
| Release to Seller | When the admin records the decision | Eligible net earnings become available for withdrawal |
| Partial Refund | When verified simulated refund execution succeeds | Remaining net earnings become available after the refund and commission adjustment |
| Full Refund | When verified simulated refund execution succeeds | The order becomes Refunded and seller earnings are zero |

Pending, failed, or uncertain refunds keep earnings frozen. Withdrawals remain manual. Undisputed orders retain the stored protection deadline and the normal 72-hour rule for new completions. FOD07 records final settlement separately from the original completion and protection timestamps. Decisions already recorded at migration time keep their original rules, including refunds that finish later.

FOD07-H queues approved refunds for manual simulated execution. It moves existing refunds awaiting return to Pending Execution and preserves their original amounts, return evidence and audit history. Refunds leave purchased stock deductions intact. Sellers manage inventory in Edit Listing.

An admin must explicitly authorize administrative completion for an incomplete order. If the admin independently verifies collection or delivery, they can record that attestation and explain the evidence when they record the decision. Administrative completion without that attestation does not qualify for a new verified review. A normally completed order keeps its existing review eligibility.

For pre-order food, the purchased collection snapshot governs reporting and administrative completion. Item non-delivery and buyer no-show reports require the collection window to end. PIN refusal requires the window to start. Release to Seller and Partial Refund must wait until collection starts when the order needs administrative completion. Full Refund follows the existing refund safeguards.

After approved installation, verify an in-progress service dispute and a completed order still under protection. Confirm Release to Seller clears the hold immediately, successful partial refunds release only the adjusted earnings, and failed refunds stay frozen. Check seller and admin balances, notification links, review eligibility, and that the old PIN cannot complete an admin-finalized order.
