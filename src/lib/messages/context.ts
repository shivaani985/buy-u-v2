import type { SupabaseClient } from "@supabase/supabase-js";
import { isValidUuid } from "./validation.ts";

export const chatContextLabels = {
  product: { inquiry: "Product Inquiry", shared: "Product shared", view: "View Product" },
  service: { inquiry: "Service Inquiry", shared: "Service shared", view: "View Service" },
  order: { inquiry: "Order Inquiry", shared: "Order shared", view: "View Order" },
  free: { inquiry: "Free Item Inquiry", shared: "Free Item shared", view: "View Free Item" },
} as const;

export type ChatContextKind = keyof typeof chatContextLabels;

export interface ChatTarget {
  kind: ChatContextKind;
  targetId: string;
  variantId?: string | null;
  itemId?: string | null;
}

export interface ChatReference extends ChatTarget {
  title?: string;
  imagePath?: string;
  imageUrl?: string;
  priceMinSen?: number;
  priceMaxSen?: number;
  quantity?: number;
  variation?: Record<string, string>;
  code?: string;
  orderStatus?: string;
  availability?: string;
  unavailable?: string;
  pickup?: string;
  expiresAt?: string;
  href?: string;
  canBargain?: boolean;
  foodCutoff?: string;
  foodCutoffs?: string[];
  foodPickupAreas?: string[];
  foodPickupStart?: string;
  foodPickupEnd?: string;
}

export function parseChatTarget(input: {
  kind?: unknown;
  targetId?: unknown;
  variantId?: unknown;
  itemId?: unknown;
}): ChatTarget | null {
  const { kind, targetId, variantId, itemId } = input;
  if (typeof kind !== "string" || !Object.hasOwn(chatContextLabels, kind) ||
      typeof targetId !== "string" || !isValidUuid(targetId)) return null;
  if (variantId != null && ((kind !== "product" && kind !== "service") ||
      typeof variantId !== "string" || !isValidUuid(variantId))) return null;
  if (itemId != null && (kind !== "order" || typeof itemId !== "string" || !isValidUuid(itemId))) return null;
  return { kind: kind as ChatContextKind, targetId: targetId.trim(), variantId: variantId?.trim(), itemId: itemId?.trim() };
}

export function contextArgs(target: ChatTarget) {
  return {
    p_kind: target.kind,
    p_target: target.targetId,
    p_variant: target.variantId ?? null,
    p_item: target.itemId ?? null,
  };
}

export async function enrichOrderReferenceImages(
  client: SupabaseClient,
  references: ChatReference[]
): Promise<void> {
  const needsImage = references.filter(
    (ref) =>
      ref.kind === "order" &&
      !ref.imageUrl &&
      !ref.imagePath &&
      !ref.unavailable &&
      isValidUuid(ref.targetId)
  );
  if (needsImage.length === 0) return;

  const orderIds = [...new Set(needsImage.map((ref) => ref.targetId))];
  const { data: itemRows } = await client
    .from("order_items")
    .select("id,order_id,listing_id,image_path")
    .in("order_id", orderIds)
    .order("id");

  const items = (itemRows ?? []) as Array<{
    id: string;
    order_id: string;
    listing_id: string | null;
    image_path: string | null;
  }>;
  if (items.length === 0) return;

  const byOrder = new Map<string, typeof items>();
  for (const item of items) {
    const list = byOrder.get(item.order_id) ?? [];
    list.push(item);
    byOrder.set(item.order_id, list);
  }

  const pendingListingFallback: Array<{ ref: ChatReference; listingId: string }> = [];
  for (const ref of needsImage) {
    const orderItems = byOrder.get(ref.targetId);
    if (!orderItems || orderItems.length === 0) continue;
    const chosen =
      (ref.itemId ? orderItems.find((it) => it.id === ref.itemId) : null) ??
      orderItems.find((it) => Boolean(it.image_path?.trim())) ??
      orderItems[0];
    if (chosen?.image_path?.trim()) {
      ref.imagePath = chosen.image_path.trim();
    } else if (chosen?.listing_id) {
      pendingListingFallback.push({ ref, listingId: chosen.listing_id });
    }
  }

  if (pendingListingFallback.length === 0) return;
  const listingIds = [...new Set(pendingListingFallback.map((x) => x.listingId))];
  const { data: listingRows } = await client
    .from("listings")
    .select("id,image_paths")
    .in("id", listingIds);

  const coverByListing = new Map<string, string>();
  for (const row of (listingRows ?? []) as Array<{ id: string; image_paths?: string[] | null }>) {
    const first = Array.isArray(row.image_paths)
      ? row.image_paths.find((p) => typeof p === "string" && p.trim().length > 0)
      : null;
    if (first) coverByListing.set(row.id, first.trim());
  }

  for (const { ref, listingId } of pendingListingFallback) {
    const cover = coverByListing.get(listingId);
    if (cover) ref.imagePath = cover;
  }
}

export async function loadChatReferences(client: SupabaseClient, ids: string[]) {
  const unique = [...new Set(ids)];
  const requests = [];
  for (let start = 0; start < unique.length; start += 300) {
    requests.push(client.rpc("read_chat_contexts", { p_messages: unique.slice(start, start + 300) }));
  }
  const results = await Promise.all(requests);
  const refs = new Map<string, ChatReference>(results.flatMap(({ data }) =>
    ((data ?? []) as { message_id: string; reference: ChatReference }[]).map((row) => [row.message_id, row.reference])
  ));
  await enrichOrderReferenceImages(client, [...refs.values()]);
  return refs;
}

export function chatPreview(body: string, attachmentCount: number, reference?: ChatReference | null) {
  return body || (reference ? chatContextLabels[reference.kind].shared
    : attachmentCount ? "Sent an attachment" : "New message");
}
