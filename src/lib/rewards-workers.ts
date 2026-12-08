import type { SupabaseClient } from "@supabase/supabase-js";

export type RewardsWorkerTask = "points" | "expiry" | "reservations" | "health";

export type ReleaseReservedCouponFn = (input: {
  checkoutSessionId: string;
  checkoutCode: string;
  billCode: string | null;
  billState: string | null;
  paymentDeadline: string | null;
}) => Promise<{ released: boolean; outcome: string }>;

export interface RewardsWorkerCycleReport {
  ok: boolean;
  ranAt: string;
  points?: unknown;
  expiry?: unknown;
  reservations?: {
    checked: number;
    released: number;
    retained: number;
    errors: number;
  };
  health?: unknown;
  errors: Record<string, string>;
}

interface UnresolvedReservationRow {
  voucher_id: string;
  checkout_session_id: string;
  checkout_code: string;
  checkout_status: string;
  payment_status: string;
  bill_code: string | null;
  bill_creation_state: string | null;
  payment_deadline: string | null;
}

/**
 * Runs a bounded, idempotent, recoverable cycle of Rewards maintenance workers:
 * - Points reconciliation & verification-award backfill cursor sweep
 * - Coupon expiry (continues even when issuance is paused; never touches reserved vouchers)
 * - Unresolved coupon reservation reconciliation (never releases prematurely)
 * - Operational health & late-payment monitoring snapshot
 */
export async function runRewardsWorkersCycle(options?: {
  tasks?: RewardsWorkerTask[];
  pointsLimit?: number;
  expiryLimit?: number;
  reservationsMinAgeMinutes?: number;
  reservationsLimit?: number;
  serviceClient?: SupabaseClient | null;
  releaseFn?: ReleaseReservedCouponFn;
}): Promise<RewardsWorkerCycleReport> {
  const ranAt = new Date().toISOString();
  const tasks = new Set<RewardsWorkerTask>(
    options?.tasks?.length ? options.tasks : ["points", "expiry", "reservations", "health"]
  );
  const service =
    options?.serviceClient ??
    (await import("./supabase/service")).getServerServiceClient();
  const report: RewardsWorkerCycleReport = { ok: true, ranAt, errors: {} };

  if (!service) {
    return {
      ok: false,
      ranAt,
      errors: { service: "Supabase service client is unavailable." },
    };
  }

  if (tasks.has("points")) {
    const limit = Math.min(20, Math.max(1, options?.pointsLimit ?? 10));
    const { data, error } = await service.rpc("run_rewards_points_worker_batch", { p_limit: limit });
    if (error) {
      report.ok = false;
      report.errors.points = error.message;
    } else {
      report.points = data;
    }
  }

  if (tasks.has("expiry")) {
    const limit = Math.min(100, Math.max(1, options?.expiryLimit ?? 50));
    const { data, error } = await service.rpc("run_rewards_coupon_expiry_batch", { p_limit: limit });
    if (error) {
      report.ok = false;
      report.errors.expiry = error.message;
    } else {
      report.expiry = data;
    }
  }

  if (tasks.has("reservations")) {
    const minAge = Math.min(10080, Math.max(0, options?.reservationsMinAgeMinutes ?? 15));
    const limit = Math.min(50, Math.max(1, options?.reservationsLimit ?? 20));
    const { data, error } = await service.rpc("get_rewards_unresolved_reservations_batch", {
      p_min_age_minutes: minAge,
      p_limit: limit,
    });
    if (error) {
      report.ok = false;
      report.errors.reservations = error.message;
    } else {
      const rows = Array.isArray(data) ? (data as UnresolvedReservationRow[]) : [];
      const release =
        options?.releaseFn ??
        (await import("./payments/toyyibpay-server")).releaseReservedCouponIfNonpaymentConclusive;
      let released = 0;
      let retained = 0;
      let errCount = 0;
      for (const row of rows) {
        try {
          const outcome = await release({
            checkoutSessionId: row.checkout_session_id,
            checkoutCode: row.checkout_code,
            billCode: row.bill_code,
            billState: row.bill_creation_state,
            paymentDeadline: row.payment_deadline,
          });
          if (outcome.released) released += 1;
          else retained += 1;
        } catch {
          errCount += 1;
        }
      }
      report.reservations = { checked: rows.length, released, retained, errors: errCount };
      if (errCount > 0) report.ok = false;
    }
  }

  if (tasks.has("health")) {
    const { data, error } = await service.rpc("get_rewards_ops_health");
    if (error) {
      report.ok = false;
      report.errors.health = error.message;
    } else {
      report.health = data;
    }
  }

  return report;
}
