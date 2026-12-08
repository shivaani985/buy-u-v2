import { readOrderPages, readOrderRelations } from "@/lib/orders/read";
import type { SupabaseClient } from "@supabase/supabase-js";
import {
  buildPrivateDisputeEvidenceUrl,
  type DisputeRole,
  type DisputeStatus,
} from "@/lib/disputes/validation";
import {
  loadOrderItemMediaContext,
  resolveOrderItemImageWithContext,
} from "@/lib/orders/item-context";
import {
  evaluateSellerEligibility,
  type SellerEligibilityResult,
} from "@/lib/seller/validation";
import { getPublicSupabaseEnv } from "@/lib/supabase/env";
import { fetchAllStrict } from "@/lib/admin/pagination";
import { createSupabaseServerClient } from "@/lib/supabase/server";
import { getServerServiceClient } from "@/lib/supabase/service";
import type { AuthSessionSummary } from "@/types/marketplace";

export interface DisputeEvidenceLink {
  path: string;
  url: string;
}

export interface OrderDisputeSummaryView {
  id: string;
  disputeCode: string;
  orderId: string;
  reason: string;
  reasonCode: string | null;
  description: string | null;
  reporterRole: DisputeRole;
  customReason: string | null;
  reportEvidence: DisputeEvidenceLink[];
  buyerResponse: string | null;
  buyerEvidence: DisputeEvidenceLink[];
  buyerRespondedAt: string | null;
  previousOrderStatus: string | null;
  sellerResponse: string | null;
  sellerEvidence: DisputeEvidenceLink[];
  sellerRespondedAt: string | null;
  status: DisputeStatus;
  underReviewAt: string | null;
  resolutionType: string | null;
  resolutionExplanation: string | null;
  refundAmountSen: number | null;
  refundExecutionStatus: string;
  refundReference: string | null;
  refund: {
    status: string;


    sellerDeductionSen?: number | null;
    amountSen?: number | null;
    commissionReversalSen?: number | null;
    completedAt?: string | null;
  } | null;
  resolvedAt: string | null;
  createdAt: string;
}

export interface SellerDisputeItemView extends OrderDisputeSummaryView {
  orderCode: string;
  orderStatus: string;
  buyerName: string;
  subtotalSen: number;
  discountSen?: number;
  commissionSen?: number | null;
  sellerNetSen: number;
  completedAt: string | null;
  protectionExpiresAt: string | null;
  disputeSettledAt: string | null;
  completionMethod: string | null;
  collectionAreaName: string;
  isServiceOrder: boolean;
  items: Array<{
    id: string;
    title: string;
    quantity: number;
    unitSen: number;
    imageUrl: string | null;
    variantLabel?: string | null;
    isService: boolean;
    serviceMode: string | null;
    serviceRequirements: string | null;
    serviceAttachmentPaths: string[];
  }>;
}

export interface AdminDisputeItemView extends SellerDisputeItemView {
  sellerName: string;
  adminNotes: string | null;
  orderType: string;
  discountSen: number;
  commissionSen: number | null;
}

export type AdminDisputeResolution = Pick<AdminDisputeItemView,
  "resolutionType" | "resolutionExplanation" | "refundAmountSen" | "refundExecutionStatus" | "resolvedAt" | "orderStatus"
> & { status: "resolved" };

const SAFE_DISPUTE_SELECT =
  "id,dispute_code,order_id,reason,reason_code,description,evidence_paths,previous_order_status,seller_response,seller_evidence_paths,seller_responded_at,status,under_review_at,resolution_type,resolution_explanation,refund_amount_sen,refund_execution_status,refund_ref,resolved_at,created_at,reporter_role,custom_reason,buyer_response,buyer_evidence_paths,buyer_responded_at";

interface RawDisputeRow {
  id: string;
  dispute_code: string | null;
  order_id: string;
  reason: string;
  reason_code: string | null;
  description: string | null;
  reporter_role: DisputeRole;
  custom_reason: string | null;
  buyer_response: string | null;
  buyer_evidence_paths: string[] | null;
  buyer_responded_at: string | null;
  evidence_paths: string[] | null;
  previous_order_status: string | null;
  seller_response: string | null;
  seller_evidence_paths: string[] | null;
  seller_responded_at: string | null;
  status: string;
  under_review_at: string | null;
  resolution_type: string | null;
  resolution_explanation: string | null;
  refund_amount_sen: number | null;
  refund_execution_status: string | null;
  refund_ref: string | null;
  resolved_at: string | null;
  created_at: string;
  admin_notes?: string | null;
}

async function readDisputeRefunds(client: SupabaseClient, rows: RawDisputeRow[]) {
  const ids = rows.filter((row) => row.resolution_type === "full_refund" || row.resolution_type === "partial_refund").map((row) => row.id);
  const { data, error } = await readOrderRelations(ids, (batch, start, end) => client.from("order_refunds")
    .select("id,dispute_id,status,refund_amount_sen,commission_reversal_sen,seller_deduction_sen,completed_at", { count: "exact" })
    .in("dispute_id", batch).order("id").range(start, end), true);
  return {
    error,
    refunds: new Map((data ?? []).map((row) => [row.dispute_id, {
      status: row.status,
      amountSen: row.refund_amount_sen,
      commissionReversalSen: row.commission_reversal_sen,
      sellerDeductionSen: row.seller_deduction_sen,
      completedAt: row.completed_at,
    }])),
  };
}

function mapDisputeRow(row: RawDisputeRow, refund: OrderDisputeSummaryView["refund"] = null): OrderDisputeSummaryView {
  return {
    id: row.id,
    disputeCode:
      row.dispute_code || `DSP-${row.id.replace(/-/g, "").slice(0, 6).toUpperCase()}`,
    orderId: row.order_id,
    reason: row.reason,
    reasonCode: row.reason_code,
    description: row.description,
    reporterRole: row.reporter_role,
    customReason: row.custom_reason,
    reportEvidence: (row.evidence_paths ?? []).map((p) => ({
      path: p,
      url: buildPrivateDisputeEvidenceUrl(row.order_id, p),
    })),
    buyerResponse: row.buyer_response,
    buyerRespondedAt: row.buyer_responded_at,
    buyerEvidence: (row.buyer_evidence_paths ?? []).map((p) => ({
      path: p,
      url: buildPrivateDisputeEvidenceUrl(row.order_id, p),
    })),
    previousOrderStatus: row.previous_order_status,
    sellerResponse: row.seller_response,
    sellerEvidence: (row.seller_evidence_paths ?? []).map((p) => ({
      path: p,
      url: buildPrivateDisputeEvidenceUrl(row.order_id, p),
    })),
    sellerRespondedAt: row.seller_responded_at,
    status: (row.status as DisputeStatus) || "open",
    underReviewAt: row.under_review_at,
    resolutionType: row.resolution_type,
    resolutionExplanation: row.resolution_explanation,
    refundAmountSen: row.refund_amount_sen,
    refundExecutionStatus: row.refund_execution_status || "not_applicable",
    refundReference: row.refund_ref,
    refund,
    resolvedAt: row.resolved_at,
    createdAt: row.created_at,
  };
}

export async function getLatestDisputesByOrderIds(
  orderIds: string[]
): Promise<Map<string, OrderDisputeSummaryView>> {
  const map = new Map<string, OrderDisputeSummaryView>();
  if (orderIds.length === 0) return map;

  const supabase = await createSupabaseServerClient();
  if (!supabase) return map;

  const { data } = await readOrderRelations(orderIds, (batch, start, end) => supabase
    .from("order_disputes")
    .select(SAFE_DISPUTE_SELECT)
    .in("order_id", batch)
    .order("created_at", { ascending: false }).order("id")
    .range(start, end));

  const rows = (data ?? []) as RawDisputeRow[];
  const { refunds } = await readDisputeRefunds(supabase, rows);
  for (const row of rows) {
    if (!map.has(row.order_id)) {
      map.set(row.order_id, mapDisputeRow(row, refunds.get(row.id)));
    }
  }
  return map;
}

export async function getSellerDisputesData(
  session: AuthSessionSummary
): Promise<{
  eligibility: SellerEligibilityResult;
  disputes: SellerDisputeItemView[];
  error?: string;
  serverNow?: number;
}> {
  const eligibility = evaluateSellerEligibility(session);
  const sellerId = session.profile?.id;
  if (!eligibility.eligible || !sellerId) {
    return { eligibility, disputes: [] };
  }

  const env = getPublicSupabaseEnv();
  const supabase = await createSupabaseServerClient();
  if (!env || !supabase) {
    return {
      eligibility,
      disputes: [],
      error: "Supabase client is not configured.",
    };
  }

  const count = { count: "exact" } as const;
  const cases = await readOrderPages((start, end) => supabase.from("order_disputes")
    .select(`${SAFE_DISPUTE_SELECT},orders!inner(seller_id)`, count).eq("orders.seller_id", sellerId)
    .order("created_at", { ascending: false }).order("id").range(start, end), true);
  if (cases.error) return { eligibility, disputes: [], error: "Could not load disputes right now." };

  const disputeRows = (cases.data ?? []) as unknown as RawDisputeRow[];
  const orderIds = [...new Set(disputeRows.map((row) => row.order_id))];
  const [ordersRes, itemsRes, refundRes] = await Promise.all([
    readOrderRelations(orderIds, (batch, start, end) => supabase.from("orders")
      .select("id,order_code,buyer_id,status,subtotal_sen,commission_sen,seller_net_sen,completed_at,protection_expires_at,dispute_settled_at,completed_method,collection_area_name", count)
      .eq("seller_id", sellerId).in("id", batch).order("id").range(start, end), true),
    readOrderRelations(orderIds, (batch, start, end) => supabase.from("order_items")
      .select("id,order_id,listing_id,variant_id,variant_snapshot,title_snapshot,quantity,unit_sen,image_path,is_service,service_mode", count)
      .in("order_id", batch).order("id").range(start, end), true),
    readDisputeRefunds(supabase, disputeRows),
  ]);
  const orders = ordersRes.data ?? [];
  if (ordersRes.error || itemsRes.error || refundRes.error ||
      orders.length !== orderIds.length ||
      new Set((itemsRes.data ?? []).map((row) => row.order_id)).size !== orderIds.length) {
    return { eligibility, disputes: [], error: "Could not load your disputes and their order or refund details. Please try again." };
  }

  const orderMap = new Map(orders.map((row) => [row.id, row]));
  const buyerIds = [...new Set(orders.map((row) => row.buyer_id))];
  const buyersRes = await readOrderRelations(buyerIds, (batch, start, end) => supabase.from("public_profiles")
    .select("id,display_name", count).in("id", batch).order("id").range(start, end), true);
  if (buyersRes.error) return { eligibility, disputes: [], error: "Could not load dispute participants. Please try again." };
  const { refunds } = refundRes;

  const buyerNames = new Map<string, string>();
  for (const b of (buyersRes.data ?? []) as Array<{
    id: string;
    display_name: string | null;
  }>) {
    if (b.display_name?.trim()) buyerNames.set(b.id, b.display_name.trim());
  }

  const rawSellerDisputeItems = (itemsRes.data ?? []) as Array<{
    id: string;
    order_id: string;
    listing_id: string | null;
    variant_id?: string | null;
    variant_snapshot?: Record<string, unknown> | null;
    title_snapshot: string;
    quantity: number;
    unit_sen: number;
    image_path: string | null;
    is_service?: boolean | null;
    service_mode?: string | null;
  }>;
  const sellerItemMediaCtx = await loadOrderItemMediaContext(
    supabase,
    rawSellerDisputeItems
  );

  const formatVariantSnapshot = (
    snap: Record<string, unknown> | null | undefined
  ): string | null => {
    if (!snap || typeof snap !== "object") return null;
    const direct =
      typeof snap.label === "string"
        ? snap.label
        : typeof snap.name === "string"
          ? snap.name
          : typeof snap.title === "string"
            ? snap.title
            : null;
    if (direct?.trim()) return direct.trim();
    const parts = Object.entries(snap)
      .filter(
        ([k, v]) =>
          !["id", "sku", "price_sen", "image_path"].includes(k) &&
          typeof v === "string" &&
          v.trim().length > 0
      )
      .map(([, v]) => (v as string).trim());
    return parts.length > 0 ? parts.join(" Â· ") : null;
  };

  const itemsByOrder = new Map<string, SellerDisputeItemView["items"]>();
  for (const it of rawSellerDisputeItems) {
    const list = itemsByOrder.get(it.order_id) ?? [];
    list.push({
      id: it.id,
      title: it.title_snapshot,
      quantity: Number(it.quantity ?? 1),
      unitSen: Number(it.unit_sen ?? 0),
      imageUrl: resolveOrderItemImageWithContext(it, sellerItemMediaCtx, env.url),
      variantLabel: formatVariantSnapshot(it.variant_snapshot),
      isService: Boolean(it.is_service),
      serviceMode: it.service_mode ?? null,
      serviceRequirements: null,
      serviceAttachmentPaths: [],
    });
    itemsByOrder.set(it.order_id, list);
  }

  const disputes: SellerDisputeItemView[] = disputeRows
    .map((row): SellerDisputeItemView | null => {
      const ord = orderMap.get(row.order_id);
      if (!ord) return null;
      const items = itemsByOrder.get(ord.id) ?? [];
      return {
        ...mapDisputeRow(row, refunds.get(row.id)),
        orderCode: ord.order_code,
        orderStatus: ord.status,
        buyerName: buyerNames.get(ord.buyer_id) ?? "UMSKAL Member",
        subtotalSen: Number(ord.subtotal_sen ?? 0),
        commissionSen: typeof ord.commission_sen === 'number' ? ord.commission_sen : null,
        sellerNetSen: Number(ord.seller_net_sen ?? 0),
        completedAt: ord.completed_at ?? null,
        protectionExpiresAt: ord.protection_expires_at ?? null,
        disputeSettledAt: ord.dispute_settled_at,
        completionMethod: ord.completed_method,
        collectionAreaName: ord.collection_area_name || "Campus Collection Point",
        isServiceOrder: items.some((it) => it.isService),
        items,
      };
    })
    .filter((d): d is SellerDisputeItemView => d !== null);

  return { eligibility, disputes, serverNow: Date.now() };
}

export async function getAdminDisputesData(
  session: AuthSessionSummary
): Promise<{ disputes: AdminDisputeItemView[]; error?: string }> {
  if (!session.isAuthenticated || !session.isActiveAdmin) {
    return { disputes: [], error: "Administrator access required." };
  }

  const env = getPublicSupabaseEnv();
  const service = getServerServiceClient();
  if (!env || !service) {
    return { disputes: [], error: "Admin database client unavailable." };
  }

  const { data: rawDisputes, error: dispErr } = await fetchAllStrict<RawDisputeRow>((from, to) =>
    service
      .from("order_disputes")
      .select(`${SAFE_DISPUTE_SELECT},admin_notes`)
      .order("created_at", { ascending: false })
      .order("id", { ascending: false })
      .range(from, to)
  );

  if (dispErr) {
    return { disputes: [], error: "Could not load disputes queue." };
  }

  const disputeRows = (rawDisputes ?? []) as RawDisputeRow[];
  const { refunds } = await readDisputeRefunds(service, disputeRows);
  if (disputeRows.length === 0) {
    return { disputes: [] };
  }

  const orderIds = Array.from(new Set(disputeRows.map((d) => d.order_id)));
  const [ordersRes, itemsRes] = await Promise.all([
    service
      .from("orders")
      .select(
        "id,order_code,buyer_id,seller_id,status,subtotal_sen,discount_sen,commission_sen,seller_net_sen,completed_at,protection_expires_at,dispute_settled_at,completed_method,collection_area_name"
      )
      .in("id", orderIds),
    service
      .from("order_items")
      .select(
        "id,order_id,listing_id,variant_id,variant_snapshot,title_snapshot,quantity,unit_sen,image_path,is_service,service_mode,service_requirements,service_attachment_paths,is_food,availability_mode"
      )
      .in("order_id", orderIds),
  ]);

  const orders = (ordersRes.data ?? []) as Array<{
    id: string;
    order_code: string;
    buyer_id: string;
    seller_id: string;
    status: string;
    subtotal_sen: number;
    discount_sen?: number | null;
    commission_sen?: number | null;
    seller_net_sen: number;
    completed_at: string | null;
    protection_expires_at: string | null;
    dispute_settled_at: string | null;
    completed_method: string | null;
    collection_area_name: string | null;
  }>;
  const orderMap = new Map(orders.map((o) => [o.id, o]));
  const profileIds = Array.from(
    new Set(orders.flatMap((o) => [o.buyer_id, o.seller_id]))
  );
  const rawAdminDisputeItems = (itemsRes.data ?? []) as Array<{
    id: string;
    order_id: string;
    listing_id: string | null;
    variant_id?: string | null;
    variant_snapshot?: Record<string, unknown> | null;
    title_snapshot: string;
    quantity: number;
    unit_sen: number;
    image_path: string | null;
    is_service?: boolean | null;
    is_food?: boolean | null;
    availability_mode?: string | null;
    service_mode?: string | null;
    service_requirements?: string | null;
    service_attachment_paths?: string[] | null;
  }>;

  const [{ data: profiles }, adminItemMediaCtx] = await Promise.all([
    service
      .from("profiles")
      .select("id,display_name,full_name,email")
      .in("id", profileIds),
    loadOrderItemMediaContext(service, rawAdminDisputeItems),
  ]);

  const nameMap = new Map<string, string>();
  for (const p of (profiles ?? []) as Array<{
    id: string;
    display_name: string | null;
    full_name: string | null;
    email: string | null;
  }>) {
    nameMap.set(
      p.id,
      p.display_name?.trim() || p.full_name?.trim() || p.email || "UMSKAL Member"
    );
  }

  const itemsByOrder = new Map<string, SellerDisputeItemView["items"]>();
  const typesByOrder = new Map<string, string>();
  for (const it of rawAdminDisputeItems) {
    if (it.is_service) typesByOrder.set(it.order_id, "Student Service");
    else if (it.is_food) typesByOrder.set(it.order_id,
      it.availability_mode === "pre_order" ? "Pre-order Food" : "Packaged Food");
    const list = itemsByOrder.get(it.order_id) ?? [];
    list.push({
      id: it.id,
      title: it.title_snapshot,
      quantity: Number(it.quantity ?? 1),
      unitSen: Number(it.unit_sen ?? 0),
      imageUrl: resolveOrderItemImageWithContext(it, adminItemMediaCtx, env.url),
      isService: Boolean(it.is_service),
      serviceMode: it.service_mode ?? null,
      serviceRequirements: it.service_requirements ?? null,
      serviceAttachmentPaths: Array.isArray(it.service_attachment_paths)
        ? it.service_attachment_paths
        : [],
    });
    itemsByOrder.set(it.order_id, list);
  }

  const disputes: AdminDisputeItemView[] = disputeRows
    .map((row) => {
      const ord = orderMap.get(row.order_id);
      if (!ord) return null;
      const items = itemsByOrder.get(ord.id) ?? [];
      return {
        ...mapDisputeRow(row, refunds.get(row.id)),
        orderCode: ord.order_code,
        orderStatus: ord.status,
        buyerName: nameMap.get(ord.buyer_id) ?? "UMSKAL Member",
        sellerName: nameMap.get(ord.seller_id) ?? "UMSKAL Seller",
        orderType: typesByOrder.get(ord.id) ?? "Physical Product",
        subtotalSen: Number(ord.subtotal_sen ?? 0),
        discountSen: Number(ord.discount_sen ?? 0),
        commissionSen: typeof ord.commission_sen === "number" ? ord.commission_sen : null,
        sellerNetSen: Number(ord.seller_net_sen ?? 0),
        completedAt: ord.completed_at ?? null,
        protectionExpiresAt: ord.protection_expires_at ?? null,
        disputeSettledAt: ord.dispute_settled_at,
        completionMethod: ord.completed_method,
        collectionAreaName: ord.collection_area_name || "Campus Collection Point",
        isServiceOrder: items.some((it) => it.isService),
        items,
        adminNotes: row.admin_notes ?? null,
      };
    })
    .filter((d): d is AdminDisputeItemView => d !== null);

  return { disputes };
}
