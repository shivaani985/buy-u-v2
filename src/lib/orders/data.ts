import { resolvePublicStorageUrl } from "@/lib/format";
import { readOrderPages, readOrderRelations } from "@/lib/orders/read";
import { evaluateBuyerEligibility, type BuyerEligibilityResult } from "@/lib/buyer/validation";
import {
  getLatestDisputesByOrderIds,
  type OrderDisputeSummaryView,
} from "@/lib/disputes/data";
import {
  loadOrderItemMediaContext,
  resolveCompletedOrdersRepurchaseMap,
  resolveOrderItemImageWithContext,
} from "@/lib/orders/item-context";
import {
  buildReviewMediaProxyUrl,
  type ItemRepurchaseState,
  type ReviewMediaAttachment,
} from "@/lib/reviews/presentation";
import { formatVariationOptionLabel } from "@/lib/seller/variations";
import { getPublicSupabaseEnv } from "@/lib/supabase/env";
import { createSupabaseServerClient } from "@/lib/supabase/server";
import { getServerServiceClient } from "@/lib/supabase/service";
import type { AuthSessionSummary } from "@/types/marketplace";

export interface BuyerOrderItemView {
  id: string;
  listingId: string | null;
  variantId: string | null;
  title: string;
  variantLabel: string | null;
  unitSen: number;
  quantity: number;
  imageUrl: string | null;
  isService: boolean;
  isFood?: boolean;
  availabilityMode?: string | null;
  serviceMode: string | null;
  pickupNote: string | null;
  pickupWindowStart: string | null;
  pickupWindowEnd?: string | null;
  preorderCloseAt?: string | null;
  serviceRequirements: string | null;
  serviceAttachmentPaths: string[];
  repurchase?: ItemRepurchaseState;
}

export interface BuyerOrderPaymentView {
  billCode: string;
  billUrl: string | null;
  status: string;
  transactionRef: string | null;
  verifiedAt: string | null;
}

export interface BuyerOrderRefundView {
  id: string;
  refundCode: string;
  refundType: string;
  refundAmountSen: number;
  buyerRefundSen: number;
  subsidyRecoverySen: number;
  status: string;
  refundRef: string | null;
  completedAt: string | null;
}

export interface BuyerOrderReviewView {
  id: string;
  orderId: string;
  listingId: string | null;
  rating: number;
  comment: string;
  sellerResponse: string | null;
  hidden: boolean;
  isAnonymous: boolean;
  imagePaths: string[];
  videoPath: string | null;
  media: ReviewMediaAttachment[];
  editedAt: string | null;
  createdAt: string;
}

export interface BuyerOrderView {
  id: string;
  orderCode: string;
  source: string;
  checkoutSessionId: string | null;
  sellerId: string;
  sellerName: string;
  sellerLogoUrl?: string | null;
  buyerDisplayName: string;
  status: string;
  subtotalSen: number;
  discountSen: number;
  fpxFeeSen: number;
  totalPaidSen: number;
  collectionAreaName: string;
  paymentDeadline: string | null;
  paidAt: string | null;
  handedOverAt: string | null;
  completedAt: string | null;
  createdAt: string;
  protectionExpiresAt: string | null;
  disputeSettledAt?: string | null;
  completionMethod?: string | null;
  adminFulfilmentVerifiedAt?: string | null;
  paymentVerified: boolean;
  checkout: Omit<BuyerPendingCheckoutView, "orders"> | null;
  latestPayment: BuyerOrderPaymentView | null;
  dispute: OrderDisputeSummaryView | null;
  refund: BuyerOrderRefundView | null;
  reviews: BuyerOrderReviewView[];
  items: BuyerOrderItemView[];
  isServiceOrder: boolean;
}

export interface BuyerPendingCheckoutView {
  id: string;
  checkoutCode: string;
  source: string;
  status: string;
  paymentStatus: string;
  transactionRef: string | null;
  paidAt: string | null;
  combinedSubtotalSen: number;
  discountSen: number;
  fpxFeeSen: number;
  totalPaidSen: number;
  paymentDeadline: string;
  billCode: string | null;
  billUrl: string | null;
  createdAt: string;
  orders: BuyerOrderView[];
}

export interface BuyerOrdersPageData {
  eligibility: BuyerEligibilityResult;
  pendingCheckouts: BuyerPendingCheckoutView[];
  orders: BuyerOrderView[];
  error?: string;
  serverNow: number;
}

export async function getBuyerOrdersData(
  session: AuthSessionSummary,
  target?: { orderId: string } | { checkoutId: string }
): Promise<BuyerOrdersPageData> {
  const serverNow = Date.now();
  const eligibility = evaluateBuyerEligibility(session);
  if (!eligibility.eligible || !eligibility.userId) {
    return { serverNow, eligibility, pendingCheckouts: [], orders: [] };
  }

  const env = getPublicSupabaseEnv();
  const supabase = await createSupabaseServerClient();
  if (!env || !supabase) {
    return {
      serverNow,
      eligibility,
      pendingCheckouts: [],
      orders: [],
      error: "Supabase client is not configured.",
    };
  }

  let query = supabase
    .from("orders")
    .select(
      "id,order_code,source,checkout_session_id,seller_id,status,subtotal_sen,fpx_fee_sen,total_paid_sen,collection_area_name,payment_deadline,paid_at,handed_over_at,completed_at,protection_expires_at,dispute_settled_at,completed_method,admin_fulfilment_verified_at,created_at"
    )
    .eq("buyer_id", eligibility.userId)
    .order("created_at", { ascending: false }).order("id", { ascending: false });
  if (target) query = "orderId" in target ? query.eq("id", target.orderId) : query.eq("checkout_session_id", target.checkoutId);
  const { data: rawOrders, error: ordersErr } = await readOrderPages((start, end) => query.range(start, end));

  if (ordersErr) {
    return {
      serverNow,
      eligibility,
      pendingCheckouts: [],
      orders: [],
      error: "Could not load your orders right now.",
    };
  }

  const orderRows = (rawOrders ?? []) as Array<{
    id: string;
    order_code: string;
    source: string;
    checkout_session_id: string | null;
    seller_id: string;
    status: string;
    subtotal_sen: number;
    discount_sen: number | null;
    fpx_fee_sen: number;
    total_paid_sen: number;
    collection_area_name: string | null;
    payment_deadline: string | null;
    paid_at: string | null;
    handed_over_at: string | null;
    completed_at: string | null;
    protection_expires_at: string | null;
    dispute_settled_at: string | null;
    completed_method: string | null;
    admin_fulfilment_verified_at: string | null;
    created_at: string;
  }>;

  if (orderRows.length === 0) {
    return { serverNow, eligibility, pendingCheckouts: [], orders: [] };
  }

  const orderIds = orderRows.map((o) => o.id);
  const checkoutSessionIds = Array.from(
    new Set(
      orderRows
        .map((o) => o.checkout_session_id)
        .filter((id): id is string => Boolean(id))
    )
  );
  const sellerIds = Array.from(new Set(orderRows.map((o) => o.seller_id)));
  const service = getServerServiceClient();

  const [itemsRes, profilesRes, storefrontsRes, paymentsRes, sessionsRes, disputesByOrder, refundsRes, reviewsRes, orderDiscountsRes] =
    await Promise.all([
      readOrderRelations(orderIds, async (batch, start, end) => {
        const res = await supabase.from("order_items")
          .select("id,order_id,listing_id,variant_id,title_snapshot,variant_snapshot,unit_sen,quantity,image_path,is_food,availability_mode,is_service,service_mode,service_requirements,service_attachment_paths,pickup_note,pickup_window_start,pickup_window_end,preorder_close_at")
          .in("order_id", batch).order("id").range(start, end);
        if (!res.error) return res;
        return supabase.from("order_items")
          .select("id,order_id,listing_id,title_snapshot,variant_snapshot,unit_sen,quantity,image_path,is_food,availability_mode,is_service,service_mode,service_requirements,service_attachment_paths,pickup_note,pickup_window_start")
          .in("order_id", batch).order("id").range(start, end);
      }),
      readOrderRelations(sellerIds, (batch, start, end) => supabase.from("public_profiles")
        .select("id,display_name").in("id", batch).order("id").range(start, end)),
      readOrderRelations(sellerIds, (batch, start, end) => supabase.from("storefronts")
        .select("seller_id,shop_name,logo_path").in("seller_id", batch).order("seller_id").range(start, end)),
      service
        ? readOrderRelations(orderRows.filter((row) => !row.checkout_session_id).map((row) => row.id),
            (batch, start, end) => service.from("payments")
              .select("order_id,bill_code,bill_url,status,transaction_ref,verified_at,created_at")
              .in("order_id", batch).order("created_at", { ascending: false }).order("id").range(start, end))
        : Promise.resolve({ data: [] }),
      readOrderRelations(checkoutSessionIds, (batch, start, end) => supabase.from("checkout_sessions")
        .select("id,checkout_code,source,status,payment_status,combined_subtotal_sen,discount_sen,fpx_fee_sen,total_paid_sen,payment_deadline,bill_code,bill_url,transaction_ref,paid_at,created_at")
        .in("id", batch).eq("buyer_id", eligibility.userId).order("id").range(start, end)),
      getLatestDisputesByOrderIds(orderIds),
      readOrderRelations(orderIds, (batch, start, end) => (service ?? supabase).from("order_refunds")
        .select("id,order_id,refund_code,refund_type,refund_amount_sen,buyer_refund_sen,subsidy_recovery_sen,status,refund_ref,completed_at")
        .in("order_id", batch).order("created_at", { ascending: false }).order("id").range(start, end)),
      readOrderRelations(orderIds, async (batch, start, end) => {
        const rpcRes = await supabase.rpc("get_my_reviews_for_orders", { p_order_ids: batch })
          .range(start, end);
        if (!rpcRes.error) return rpcRes;
        const fallback = await supabase.from("reviews")
          .select("id,order_id,listing_id,rating,comment,seller_response,hidden,created_at")
          .eq("buyer_id", eligibility.userId).in("order_id", batch).order("created_at", { ascending: false }).order("id").range(start, end);
        return fallback;
      }),
      service
        ? readOrderRelations(orderIds, (batch, start, end) => service.from("orders")
            .select("id,discount_sen").in("id", batch).eq("buyer_id", eligibility.userId).order("id").range(start, end))
        : Promise.resolve({ data: [] }),
    ]);

  if (itemsRes.error || sessionsRes.error) {
    return { serverNow, eligibility, pendingCheckouts: [], orders: [], error: "Could not load your order items or payments right now." };
  }

  const reviewsByOrder = new Map<string, BuyerOrderReviewView[]>();
  if (!reviewsRes.error && reviewsRes.data) {
    for (const rv of reviewsRes.data as Array<{
      id: string;
      order_id: string | null;
      listing_id: string | null;
      rating: number;
      comment: string;
      seller_response?: string | null;
      hidden?: boolean | null;
      is_anonymous?: boolean | null;
      image_paths?: string[] | null;
      video_path?: string | null;
      edited_at?: string | null;
      created_at: string;
    }>) {
      if (!rv.order_id) continue;
      const imagePaths = Array.isArray(rv.image_paths)
        ? rv.image_paths.filter((p) => typeof p === "string" && p.trim().length > 0)
        : [];
      const videoPath = typeof rv.video_path === "string" && rv.video_path.trim() ? rv.video_path.trim() : null;
      const media: ReviewMediaAttachment[] = [
        ...imagePaths.map((_, index) => ({
          kind: "image" as const,
          url: buildReviewMediaProxyUrl({ reviewId: rv.id, kind: "image", index }),
        })),
        ...(videoPath
          ? [{ kind: "video" as const, url: buildReviewMediaProxyUrl({ reviewId: rv.id, kind: "video" }) }]
          : []),
      ];
      const arr = reviewsByOrder.get(rv.order_id) ?? [];
      arr.push({
        id: rv.id,
        orderId: rv.order_id,
        listingId: rv.listing_id,
        rating: Number(rv.rating ?? 5),
        comment: rv.comment,
        sellerResponse: rv.seller_response ?? null,
        hidden: Boolean(rv.hidden),
        isAnonymous: Boolean(rv.is_anonymous),
        imagePaths,
        videoPath,
        media,
        editedAt: rv.edited_at ?? null,
        createdAt: rv.created_at,
      });
      reviewsByOrder.set(rv.order_id, arr);
    }
  }

  const refundByOrder = new Map<string, BuyerOrderRefundView>();
  if (!refundsRes.error && refundsRes.data) {
    for (const r of refundsRes.data as Array<{
      id: string;
      order_id: string;
      refund_code: string;
      refund_type: string;
      refund_amount_sen: number;
      buyer_refund_sen?: number | null;
      subsidy_recovery_sen?: number | null;
      status: string;
      refund_ref: string | null;
      completed_at: string | null;
    }>) {
      if (!refundByOrder.has(r.order_id)) {
        const subsidyRecoverySen = Math.max(0, Number(r.subsidy_recovery_sen ?? 0));
        const buyerRefundSen =
          typeof r.buyer_refund_sen === "number"
            ? r.buyer_refund_sen
            : Math.max(0, r.refund_amount_sen - subsidyRecoverySen);
        refundByOrder.set(r.order_id, {
          id: r.id,
          refundCode: r.refund_code,
          refundType: r.refund_type,
          refundAmountSen: r.refund_amount_sen,
          buyerRefundSen,
          subsidyRecoverySen,
          status: r.status,
          refundRef: r.refund_ref,
          completedAt: r.completed_at,
        });
      }
    }
  }

  const latestPaymentByOrder = new Map<string, BuyerOrderPaymentView>();
  const verifiedLegacyOrders = new Set<string>();
  for (const p of (paymentsRes.data ?? []) as Array<{
    order_id: string;
    bill_code: string;
    bill_url: string | null;
    status: string;
    transaction_ref: string | null;
    verified_at: string | null;
  }>) {
    const verified = p.status === "paid" && Boolean(p.verified_at);
    if (verified) verifiedLegacyOrders.add(p.order_id);
    const current = latestPaymentByOrder.get(p.order_id);
    if (p.bill_code && !p.bill_code.startsWith("creating:") &&
        (!current || (current.status !== "paid" && (verified ||
          (p.status === "late_payment_review" && current.status !== "late_payment_review"))))) {
      latestPaymentByOrder.set(p.order_id, {
        billCode: p.bill_code,
        billUrl: p.bill_url,
        status: p.status,
        transactionRef: p.transaction_ref,
        verifiedAt: p.verified_at,
      });
    }
  }

  const rawItemRows = (itemsRes.data ?? []) as Array<{
    id: string;
    order_id: string;
    listing_id: string | null;
    variant_id?: string | null;
    title_snapshot: string;
    variant_snapshot?: Record<string, string> | null;
    unit_sen: number;
    quantity: number;
    image_path: string | null;
    is_food?: boolean | null;
    availability_mode?: string | null;
    is_service?: boolean | null;
    service_mode?: string | null;
    pickup_note?: string | null;
    pickup_window_start?: string | null;
    pickup_window_end?: string | null;
    preorder_close_at?: string | null;
    service_requirements?: string | null;
    service_attachment_paths?: string[] | null;
  }>;

  const completedOrderIds = new Set(
    orderRows.filter((o) => o.status === "completed").map((o) => o.id)
  );
  const mediaClient = service ?? supabase;
  const [mediaContext, repurchaseMap] = await Promise.all([
    loadOrderItemMediaContext(mediaClient, rawItemRows),
    completedOrderIds.size > 0
      ? resolveCompletedOrdersRepurchaseMap(
          mediaClient,
          eligibility.userId,
          rawItemRows
            .filter((row) => completedOrderIds.has(row.order_id))
            .map((row) => ({
              id: row.id,
              listingId: row.listing_id,
              variantId: row.variant_id ?? null,
              variantLabel:
                row.variant_snapshot &&
                typeof row.variant_snapshot === "object" &&
                Object.keys(row.variant_snapshot).length > 0
                  ? formatVariationOptionLabel(row.variant_snapshot)
                  : null,
              isService: Boolean(row.is_service),
            }))
        )
      : Promise.resolve(new Map<string, ItemRepurchaseState>()),
  ]);

  const itemsByOrder = new Map<string, BuyerOrderItemView[]>();
  for (const row of rawItemRows) {
    const list = itemsByOrder.get(row.order_id) ?? [];
    const variantLabel =
      row.variant_snapshot &&
      typeof row.variant_snapshot === "object" &&
      Object.keys(row.variant_snapshot).length > 0
        ? formatVariationOptionLabel(row.variant_snapshot)
        : null;
    list.push({
      id: row.id,
      listingId: row.listing_id,
      variantId: row.variant_id ?? null,
      title: row.title_snapshot,
      variantLabel,
      unitSen: Number(row.unit_sen ?? 0),
      quantity: Number(row.quantity ?? 1),
      imageUrl: resolveOrderItemImageWithContext(row, mediaContext, env.url),
      isService: Boolean(row.is_service),
      isFood: Boolean(row.is_food),
      availabilityMode: row.availability_mode ?? null,
      serviceMode: row.service_mode ?? null,
      pickupNote: row.pickup_note ?? null,
      pickupWindowStart: row.pickup_window_start ?? null,
      pickupWindowEnd: row.pickup_window_end ?? null,
      preorderCloseAt: row.preorder_close_at ?? null,
      serviceRequirements: row.service_requirements ?? null,
      serviceAttachmentPaths: Array.isArray(row.service_attachment_paths)
        ? row.service_attachment_paths
        : [],
      repurchase: repurchaseMap.get(row.id),
    });
    itemsByOrder.set(row.order_id, list);
  }

  const sellerNameMap = new Map<string, string>();
  for (const p of (profilesRes.data ?? []) as Array<{
    id: string;
    display_name: string | null;
  }>) {
    if (p.display_name?.trim()) sellerNameMap.set(p.id, p.display_name.trim());
  }
  const sellerLogoMap = new Map<string, string>();
  for (const s of (storefrontsRes.data ?? []) as Array<{
    seller_id: string;
    shop_name: string | null;
    logo_path?: string | null;
  }>) {
    if (s.shop_name?.trim()) sellerNameMap.set(s.seller_id, s.shop_name.trim());
    const logoUrl = resolvePublicStorageUrl("listings", s.logo_path ?? null, env.url);
    if (logoUrl) sellerLogoMap.set(s.seller_id, logoUrl);
  }

  const checkouts = new Map<string, Omit<BuyerPendingCheckoutView, "orders">>();
  for (const s of (sessionsRes.data ?? []) as Array<{
    id: string;
    checkout_code: string;
    source: string;
    status: string;
    payment_status: string;
    combined_subtotal_sen: number;
    discount_sen: number | null;
    fpx_fee_sen: number;
    total_paid_sen: number;
    payment_deadline: string;
    bill_code: string | null;
    bill_url: string | null;
    created_at: string;
    transaction_ref: string | null;
    paid_at: string | null;
  }>) {
    checkouts.set(s.id, {
      id: s.id,
      checkoutCode: s.checkout_code,
      source: s.source,
      status: s.status,
      paymentStatus: s.payment_status,
      transactionRef: s.transaction_ref,
      paidAt: s.paid_at,
      combinedSubtotalSen: Number(s.combined_subtotal_sen),
      discountSen: Math.max(0, Number(s.discount_sen ?? 0)),
      fpxFeeSen: Number(s.fpx_fee_sen),
      totalPaidSen: Number(s.total_paid_sen),
      paymentDeadline: s.payment_deadline,
      billCode: s.bill_code && !s.bill_code.startsWith("creating:") ? s.bill_code : null,
      billUrl: s.bill_url,
      createdAt: s.created_at,
    });
  }

  const buyerDisplayName =
    session.profile?.display_name?.trim() ||
    session.profile?.full_name?.trim() ||
    "UMS Buyer";

  const orderDiscountMap = new Map<string, number>(
    ((orderDiscountsRes.data ?? []) as Array<{ id: string; discount_sen: number | null }>).map((r) => [
      r.id,
      Math.max(0, Number(r.discount_sen ?? 0)),
    ])
  );

  const allOrders: BuyerOrderView[] = orderRows.map((o) => {
    const items = itemsByOrder.get(o.id) ?? [];
    const checkout = o.checkout_session_id ? checkouts.get(o.checkout_session_id) ?? null : null;
    const latestPayment = latestPaymentByOrder.get(o.id) ?? null;
    return {
      id: o.id,
      orderCode: o.order_code,
      source: o.source,
      checkoutSessionId: o.checkout_session_id,
      sellerId: o.seller_id,
      sellerName: sellerNameMap.get(o.seller_id) ?? "UMSKAL Seller",
      sellerLogoUrl: sellerLogoMap.get(o.seller_id) ?? null,
      buyerDisplayName,
      status: o.status,
      subtotalSen: Number(o.subtotal_sen ?? 0),
      discountSen: orderDiscountMap.get(o.id) ?? 0,
      fpxFeeSen: Number(o.fpx_fee_sen ?? 0),
      totalPaidSen: Number(o.total_paid_sen ?? 0),
      collectionAreaName: o.collection_area_name?.trim() || "UMSKAL Campus",
      paymentDeadline: o.payment_deadline,
      paidAt: o.paid_at,
      handedOverAt: o.handed_over_at,
      completedAt: o.completed_at,
      createdAt: o.created_at,
      protectionExpiresAt: o.protection_expires_at,
      disputeSettledAt: o.dispute_settled_at,
      completionMethod: o.completed_method,
      adminFulfilmentVerifiedAt: o.admin_fulfilment_verified_at,
      checkout,
      paymentVerified: Boolean(o.paid_at && (o.checkout_session_id
        ? checkout?.status === "paid" && checkout.paymentStatus === "paid" && checkout.paidAt
        : verifiedLegacyOrders.has(o.id))),
      latestPayment,
      dispute: disputesByOrder.get(o.id) ?? null,
      refund: refundByOrder.get(o.id) ?? null,
      reviews: reviewsByOrder.get(o.id) ?? [],
      items,
      isServiceOrder: items.some((it) => it.isService),
    };
  });

  if (target && "orderId" in target) {
    return { serverNow: Date.now(), eligibility, pendingCheckouts: [], orders: allOrders };
  }

  const pendingCheckouts: BuyerPendingCheckoutView[] = [];
  const groupedCheckoutIds = new Set<string>();
  for (const checkout of checkouts.values()) {
    if (checkout.status === "paid" && checkout.paymentStatus !== "late_payment_review") continue;
    const children = allOrders.filter((order) => order.checkoutSessionId === checkout.id);
    if (children.length === 0) continue;
    groupedCheckoutIds.add(checkout.id);
    pendingCheckouts.push({ ...checkout, orders: children });
  }
  const orders = allOrders.filter((order) =>
    !order.checkoutSessionId || !groupedCheckoutIds.has(order.checkoutSessionId)
  );
  return { serverNow: Date.now(), eligibility, pendingCheckouts, orders };
}
