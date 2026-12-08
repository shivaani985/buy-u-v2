import type { AnalyticsDatasetInput } from "@/lib/analytics/metrics";
import { getServerServiceClient } from "@/lib/supabase/service";

const PAGE_SIZE = 1_000;
const MAX_ROWS = 50_000;

/** Required admin inputs must all be complete before any totals are published. */
export async function loadAnalyticsDataset(): Promise<AnalyticsDatasetInput | null> {
  const service = getServerServiceClient();
  if (!service) return null;

  async function readRows<T>(
    table: string,
    projection: string,
    keys = ["id"],
    options?: { onlyActive?: true; legacyColumn?: string }
  ): Promise<T[]> {
    const rows: T[] = [];
    const seen = new Set<string>();
    let columns = projection;
    let expectedCount: number | undefined;

    for (let from = 0; from < MAX_ROWS; from += PAGE_SIZE) {
      function readPage() {
        let query = service!.from(table).select(columns, { count: "exact" });
        if (options?.onlyActive) query = query.eq("active", true);
        for (const key of keys) query = query.order(key, { ascending: true });
        return query.range(from, from + PAGE_SIZE - 1);
      }

      let page = await readPage();
      const legacyColumn = options?.legacyColumn;
      if (
        from === 0 && legacyColumn && page?.error &&
        (page.error.code === "42703" || page.error.code === "PGRST204") &&
        new RegExp(`\\b${legacyColumn}\\b`).test(page.error.message)
      ) {
        columns = columns.split(",").filter((column) => column !== legacyColumn).join(",");
        page = await readPage();
      }

      const count = page?.count;
      const data: unknown = page?.data;
      if (
        !page || page.error !== null || !Array.isArray(data) ||
        typeof count !== "number" || !Number.isSafeInteger(count) ||
        count < from || count > MAX_ROWS ||
        (expectedCount !== undefined && count !== expectedCount) ||
        data.length !== Math.min(PAGE_SIZE, count - from)
      ) {
        throw new Error("Incomplete admin analytics input");
      }

      expectedCount = count;
      const fields = columns.split(",");
      for (const row of data) {
        if (!row || typeof row !== "object" || fields.some((field) => !Object.hasOwn(row, field) || row[field] === undefined)) {
          throw new Error("Malformed admin analytics row");
        }
        const values = keys.map((key) => row[key]);
        if (values.some((value) => typeof value !== "string" || value.length === 0)) {
          throw new Error("Missing admin analytics row identity");
        }
        const identity = JSON.stringify(values);
        if (seen.has(identity)) throw new Error("Duplicate admin analytics row");
        seen.add(identity);
        rows.push(row as T);
      }
      if (rows.length === count) return rows;
    }

    throw new Error("Admin analytics input exceeds the retrieval limit");
  }

  try {
    const [
      adminUsers, profiles, listings, orders, orderItems, checkoutSessions,
      legacyPayments, refunds, views, favourites, serviceRequests, freeNotices,
      freeClaims, reviews, reports, disputes,
    ] = await Promise.all([
      readRows<{ user_id: string }>("admin_users", "user_id", ["user_id"], { onlyActive: true }),
      readRows<AnalyticsDatasetInput["profiles"][number]>(
        "profiles", "id,university_role,status,faculty,created_at,last_active_at",
        ["id"], { legacyColumn: "last_active_at" }
      ),
      readRows<AnalyticsDatasetInput["listings"][number]>(
        "listings", "id,seller_id,title,kind,category_id,is_food,has_variants,quantity,reserved_quantity,status,created_at"
      ),
      readRows<AnalyticsDatasetInput["orders"][number]>(
        "orders", "id,buyer_id,seller_id,checkout_session_id,subtotal_sen,commission_sen,seller_net_sen,status,paid_at,completed_at,created_at"
      ),
      readRows<AnalyticsDatasetInput["orderItems"][number]>(
        "order_items", "id,order_id,listing_id,title_snapshot,unit_sen,quantity,is_service"
      ),
      readRows<AnalyticsDatasetInput["checkoutSessions"][number]>(
        "checkout_sessions", "id,buyer_id,status,payment_status,paid_at"
      ),
      readRows<AnalyticsDatasetInput["legacyPayments"][number]>(
        "payments", "id,order_id,status,verified_at"
      ),
      readRows<AnalyticsDatasetInput["refunds"][number]>(
        "order_refunds", "id,order_id,refund_type,refund_amount_sen,commission_reversal_sen,seller_deduction_sen,status"
      ),
      readRows<AnalyticsDatasetInput["views"][number]>(
        "listing_views", "viewer_id,listing_id,view_day,viewed_at", ["viewer_id", "listing_id", "view_day"]
      ),
      readRows<AnalyticsDatasetInput["favourites"][number]>(
        "favourites", "user_id,listing_id,created_at", ["user_id", "listing_id"]
      ),
      readRows<AnalyticsDatasetInput["serviceRequests"][number]>(
        "service_requests", "id,listing_id,buyer_id,seller_id,status,created_at,completed_at",
        ["id"], { legacyColumn: "completed_at" }
      ),
      readRows<AnalyticsDatasetInput["freeNotices"][number]>(
        "free_notices", "id,contributor_id,status,spot_id,created_at,pickup_location,expires_at,renewed_at"
      ),
      readRows<AnalyticsDatasetInput["freeClaims"][number]>(
        "free_notice_claims", "id,notice_id,donor_id,recipient_id,quantity,status,collected_at,created_at"
      ),
      readRows<AnalyticsDatasetInput["reviews"][number]>("reviews", "id,listing_id,seller_id,rating,hidden,created_at"),
      readRows<AnalyticsDatasetInput["reports"][number]>("reports", "id,reason,status,created_at,resolved_at"),
      readRows<AnalyticsDatasetInput["disputes"][number]>("order_disputes", "id,order_id,status,created_at,resolved_at"),
    ]);

    return {
      adminUserIds: adminUsers.map((admin) => admin.user_id),
      profiles, listings, orders, orderItems, checkoutSessions, legacyPayments,
      refunds, views, favourites, serviceRequests, freeNotices, freeClaims, reviews,
      reports, disputes,
    };
  } catch {
    return null;
  }
}
