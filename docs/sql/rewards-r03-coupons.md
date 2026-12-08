# R03 coupon engine

R01 treats free claims separately from points redemption. An eligible member with a negative balance may claim a zero-cost coupon under the campaign limits. The balance stays unchanged, and points-funded redemption remains blocked until the required balance recovers.

The hosted launcher uses the reviewed R03 migration, a DDL-only rollback rehearsal and fresh read-only catalog checks. Its checks pin the R02B application fingerprint and verify R03 function signatures, ownership, grants, the expiry index and all three disabled Rewards controls. The disposable fixture verifier is for the localhost lab.

Final activation must wire a bounded, monitored invocation of the private `buyu_rewards.expire_coupons` worker. It should continue processing available coupons while issuance is paused, leave unresolved reservations alone and tolerate retries. Scheduling and checkout settlement require their own activation and R05 checks.

Hosted R03 completed 2026-12-02 20:35:05 +08:00. DDL rehearsal rolled back, fresh cleanup passed, exact migration committed, and fresh post-install checks passed with unchanged baseline ebd68ed9328071a7ef225157bef702c3. All three Rewards controls remain disabled.

Independent read-only Supabase verification returned `R03_INSTALLED_PASS` on 2026-12-02 MYT, confirmed the same baseline fingerprint and verified all three controls were still disabled with no activation cutoff.
