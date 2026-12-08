# Buy-U Rewards R05 — Checkout & Financial Integration

## Summary

R05 integrates Buy-U Rewards coupons into single-seller, multi-seller, partial-cart, food, service, and negotiated-offer checkouts while keeping all three Rewards policy switches disabled (`points_capture = false`, `coupon_issuance = false`, `discounted_checkout = false`) until separate R06 activation approval.

## Database Package (`docs/sql/rewards-r05-checkout-financials.sql`)

- **Schema extensions**:
  - `public.checkout_sessions.discount_sen` + updated `total_paid_sen = combined_subtotal_sen - discount_sen + fpx_fee_sen` constraint.
  - `public.orders.discount_sen` (seller commission and `seller_net_sen` remain based on gross `subtotal_sen`).
  - `public.order_items.listing_kind` and `discount_sen` for immutable item-level attribution.
  - `public.order_refunds.buyer_refund_sen` and `subsidy_recovery_sen` (`buyer_refund_sen + subsidy_recovery_sen = refund_amount_sen`).
  - `public.financial_adjustments.kind` extended with `'subsidy_recovery'`.
  - Private RLS-enabled tables in `buyu_rewards`: `reward_subsidy_recoveries`, `reward_voucher_replacements`, `reward_coupon_nonpayment_evidence`.
- **Atomic RPCs**:
  - `public.create_cart_checkout_atomic(..., p_voucher_id DEFAULT NULL)` and `public.create_offer_checkout_atomic(..., p_voucher_id DEFAULT NULL)` with deterministic largest-remainder integer-sen allocation (`order_id ASC`, `order_item_id ASC`) and subject-level advisory locking (`hashtextextended(subject_id::text, 24402)`).
  - `public.confirm_checkout_payment_atomic` consuming reserved vouchers exactly once on verified payment and preserving reservations during `late_payment_review`.
  - `public.release_reserved_coupon_after_nonpayment_atomic` (`service_role` only) requiring conclusive internal no-bill evidence or provider bill finality + unfiltered `getBillTransactions` check (treating statuses `2` and `4` as pending/unresolved).
  - `public.admin_resolve_order_dispute_atomic`, `public.record_provider_attempt_outcome_atomic`, and `public.finalize_order_refund_atomic` supporting proportional buyer-refund / subsidy-recovery split and internal subsidy-only settlement (`INT-SUB-%`) when `buyer_refund_sen = 0`.
  - `public.admin_issue_replacement_reward_coupon` (Option B: one fresh zero-points replacement per consumed voucher after full financial resolution, respecting campaign limits/budget/window).
  - `buyu_rewards.point_candidates`, `reconcile_member_points`, `reconcile_points_page` updated to evaluate retained `buyer_funded_sen` (`>= 500` sen) and allow ordinary + discounted checkouts to coexist after activation.
  - Read RPCs: `public.get_checkout_reward_coupons`, `public.admin_reward_subsidy_report`, updated `public.admin_reward_audit`.

## Rollback & Disablement

- Before activation or any discounted checkout activity, `docs/sql/rewards-r05-checkout-financials.rollback.sql` safely removes R05 private tables and functions while refusing removal if any discounted checkout, subsidy recovery, replacement, or nonpayment evidence exists.
- After activity, disablement keeps all history intact by setting `discounted_checkout` off in `buyu_rewards.policy()`.

## Hosted Installation (Pending Separate Approval)

Use `scripts/install-rewards-r04-r05-hosted.ps1 -CheckOnly` to verify worktree, branch, PostgreSQL 17.12 client, and files. Execute without `-CheckOnly` ONLY after separate owner approval in a quiet window.

Hosted coordinated R04/R05 completed 2026-12-02 23:34:12 +08:00. DDL rehearsal rolled back, fresh cleanup passed, atomic R04+R05 migration committed, and fresh post-install checks passed. All three Rewards controls remain disabled.
