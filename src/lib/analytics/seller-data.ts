import type { SupabaseClient } from "@supabase/supabase-js";
import type { SellerAnalyticsDataset } from "./metrics.ts";

type Page = { data: unknown[] | null; error: unknown; count: number | null };
const PAGE_SIZE = 250;

async function readPages<T>(fetch: (from: number, to: number) => PromiseLike<Page>): Promise<T[]> {
  const rows: T[] = [];
  let expected: number | null = null;
  do {
    const { data, error, count } = await fetch(rows.length, rows.length + PAGE_SIZE - 1);
    if (error || !Array.isArray(data) || count === null || (expected !== null && count !== expected) ||
        data.length !== Math.min(PAGE_SIZE, count - rows.length)) {
      throw new Error("Seller reporting data is incomplete.");
    }
    expected = count;
    rows.push(...data as T[]);
  } while (rows.length < expected);
  return rows;
}

// Keep each REST filter comfortably below request URL limits.
async function readByIds<T>(ids: string[], fetch: (ids: string[], from: number, to: number) => PromiseLike<Page>) {
  const rows: T[] = [];
  for (let i = 0; i < ids.length; i += 100) {
    const batch = ids.slice(i, i + 100);
    rows.push(...await readPages<T>((from, to) => fetch(batch, from, to)));
  }
  return rows;
}

/** Callers must supply the authenticated, eligible seller's ID. */
export async function loadSellerAnalyticsDataset(
  service: SupabaseClient | null,
  sellerId: string
): Promise<SellerAnalyticsDataset | null> {
  if (!service || !sellerId) return null;
  const count = { count: "exact" } as const;
  try {
    const [listings, orders, reviews] = await Promise.all([
      readPages<SellerAnalyticsDataset["listings"][number]>((from, to) => service.from("listings")
        .select("id,seller_id,title,kind,category_id,is_food,availability_mode,has_variants,image_paths,quantity,reserved_quantity,status,created_at", count)
        .eq("seller_id", sellerId).order("id").range(from, to)),
      readPages<SellerAnalyticsDataset["orders"][number]>((from, to) => service.from("orders")
        .select("id,buyer_id,seller_id,checkout_session_id,subtotal_sen,commission_sen,seller_net_sen,status,paid_at,completed_at,created_at", count)
        .eq("seller_id", sellerId).not("paid_at", "is", null).order("id").range(from, to)),
      readPages<SellerAnalyticsDataset["reviews"][number]>((from, to) => service.from("reviews")
        .select("id,listing_id,seller_id,rating,hidden,created_at", count)
        .eq("seller_id", sellerId).eq("hidden", false).order("id").range(from, to)),
    ]);
    const listingIds = listings.map((listing) => listing.id);
    const orderIds = orders.map((order) => order.id);
    const checkoutIds = [...new Set(orders.flatMap((order) => order.checkout_session_id ? [order.checkout_session_id] : []))];
    const legacyIds = orders.filter((order) => !order.checkout_session_id).map((order) => order.id);
    const [orderItems, checkoutSessions, legacyPayments, refunds, views, favourites] = await Promise.all([
      readByIds<SellerAnalyticsDataset["orderItems"][number]>(orderIds, (ids, from, to) => service.from("order_items")
        .select("id,order_id,listing_id,title_snapshot,unit_sen,quantity,is_service,service_mode", count)
        .in("order_id", ids).order("id").range(from, to)),
      readByIds<SellerAnalyticsDataset["checkoutSessions"][number]>(checkoutIds, (ids, from, to) => service.from("checkout_sessions")
        .select("id,buyer_id,status,payment_status,paid_at", count).in("id", ids).order("id").range(from, to)),
      readByIds<SellerAnalyticsDataset["legacyPayments"][number]>(legacyIds, (ids, from, to) => service.from("payments")
        .select("order_id,status,verified_at", count).in("order_id", ids).order("order_id").range(from, to)),
      readByIds<SellerAnalyticsDataset["refunds"][number]>(orderIds, (ids, from, to) => service.from("order_refunds")
        .select("order_id,refund_type,refund_amount_sen,commission_reversal_sen,seller_deduction_sen,status", count)
        .in("order_id", ids).eq("status", "succeeded").order("id").range(from, to)),
      readByIds<SellerAnalyticsDataset["views"][number]>(listingIds, (ids, from, to) => service.from("listing_views")
        .select("viewer_id,listing_id,viewed_at", count).in("listing_id", ids)
        .order("listing_id").order("viewer_id").order("view_day").range(from, to)),
      readByIds<SellerAnalyticsDataset["favourites"][number]>(listingIds, (ids, from, to) => service.from("favourites")
        .select("user_id,listing_id", count).in("listing_id", ids).order("listing_id").order("user_id").range(from, to)),
    ]);
    if (checkoutSessions.length !== checkoutIds.length) return null;
    return { listings, orders, orderItems, checkoutSessions, legacyPayments, refunds, views, favourites, reviews };
  } catch {
    return null;
  }
}
