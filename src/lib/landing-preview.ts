import "server-only";

import { createHash } from "node:crypto";
import { foodAvailability } from "@/lib/food";
import { getServerServiceClient } from "@/lib/supabase/service";

const KINDS = ["business", "pre_loved", "service"] as const;
const LABELS = { business: "Student Business", pre_loved: "Pre-loved", service: "Services", food: "Campus Food" } as const;
type Kind = typeof KINDS[number];

type Listing = {
  id: string;
  seller_id: string;
  kind: Kind;
  title: string;
  price_sen: number;
  quantity: number;
  reserved_quantity: number | null;
  has_variants: boolean;
  image_paths: string[] | null;
  accepting_requests: boolean | null;
  is_food: boolean;
  availability_mode: string | null;
  packaged_food_acknowledged: boolean;
  food_event_closed_at: string | null;
  preorder_close_at: string | null;
  pickup_window_start: string | null;
  pickup_window_end: string | null;
};
type Variant = { listing_id: string; price_sen: number; quantity: number; reserved_quantity: number | null };
export type LandingPreview = { title: string; category: typeof LABELS[keyof typeof LABELS]; priceSen: number; fromPrice: boolean; image: string };

const COLUMNS = "id,seller_id,kind,title,price_sen,quantity,reserved_quantity,has_variants,image_paths,accepting_requests,is_food,availability_mode,packaged_food_acknowledged,food_event_closed_at,preorder_close_at,pickup_window_start,pickup_window_end";

async function eligiblePreviews(): Promise<Array<{ preview: LandingPreview; path: string; token: string }>> {
  const service = getServerServiceClient();
  if (!service) return [];
  const results = await Promise.all(KINDS.map((kind) =>
    service.from("listings").select(COLUMNS).eq("status", "published").eq("kind", kind)
      .order("published_at", { ascending: false, nullsFirst: false }).order("id").limit(30)
  ));
  if (results.some((result) => result.error)) return [];
  const listings = results.flatMap((result) => result.data ?? []) as Listing[];
  if (!listings.length) return [];

  const sellerIds = [...new Set(listings.map((listing) => listing.seller_id))];
  const variantIds = listings.filter((listing) => listing.has_variants).map((listing) => listing.id);
  const [profiles, storefronts, variants] = await Promise.all([
    service.from("profiles").select("id").in("id", sellerIds).eq("status", "active").eq("university_role", "student"),
    service.from("storefronts").select("seller_id").in("seller_id", sellerIds).eq("is_open", false),
    variantIds.length > 0
      ? service.from("listing_variants").select("listing_id,price_sen,quantity,reserved_quantity").in("listing_id", variantIds).eq("active", true)
      : Promise.resolve({ data: [], error: null }),
  ]);
  if (profiles.error || storefronts.error || variants.error) return [];

  const activeSellers = new Set((profiles.data ?? []).map((row) => row.id));
  const closedSellers = new Set((storefronts.data ?? []).map((row) => row.seller_id));
  const choices = new Map<string, Map<number, number>>();
  for (const variant of (variants.data ?? []) as Variant[]) {
    const stock = variant.quantity - (variant.reserved_quantity ?? 0);
    if (stock <= 0 || !Number.isSafeInteger(variant.price_sen) || variant.price_sen <= 0) continue;
    if (!choices.has(variant.listing_id)) choices.set(variant.listing_id, new Map());
    const prices = choices.get(variant.listing_id)!;
    prices.set(variant.price_sen, (prices.get(variant.price_sen) ?? 0) + stock);
  }

  const now = Date.now();
  const eligible = listings.flatMap((item) => {
    if (!activeSellers.has(item.seller_id) || closedSellers.has(item.seller_id) || !item.title.trim()) return [];
    const path = item.image_paths?.[0] ?? "";
    // Only allow seller-owned, existing catalogue-format paths in the public listings bucket.
    if (!path.startsWith(item.seller_id + "/") ||
        !/^[0-9a-f-]{36}\/[a-zA-Z0-9_-]+\.(?:webp|jpe?g|png)$/i.test(path)) return [];
    const variantPrices = choices.get(item.id);
    const stock = item.has_variants
      ? [...(variantPrices?.values() ?? [])].reduce((total, count) => total + count, 0)
      : item.quantity - (item.reserved_quantity ?? 0);
    if (item.kind === "service" ? item.accepting_requests === false : stock <= 0) return [];
    if (item.is_food) {
      const availability = foodAvailability({
        availabilityMode: item.availability_mode, packagedAcknowledged: item.packaged_food_acknowledged,
        closedAt: item.food_event_closed_at, preorderCloseAt: item.preorder_close_at,
        pickupWindowStart: item.pickup_window_start, pickupWindowEnd: item.pickup_window_end,
      }, stock, 0, now);
      if (availability !== "Packaged Food" && availability !== "Pre-order Open") return [];
    }
    const priceSen = item.has_variants && variantPrices ? Math.min(...variantPrices.keys()) : item.price_sen;
    if (!Number.isSafeInteger(priceSen) || priceSen <= 0 || (item.kind === "service" && priceSen < 200)) return [];
    const token = createHash("sha256").update(item.id + ":" + path).digest("hex");
    return [{
      kind: item.kind, path, token,
      preview: { title: item.title, category: item.is_food ? LABELS.food : LABELS[item.kind],
        priceSen, fromPrice: (variantPrices?.size ?? 0) > 1, image: "/api/landing-preview/" + token },
    }];
  });

  const firstOfKind = KINDS.flatMap((kind) => eligible.find((item) => item.kind === kind) ?? []);
  const used = new Set(firstOfKind.map((item) => item.token));
  const extra = eligible.find((item) => item.preview.category === LABELS.food && !used.has(item.token))
    ?? eligible.find((item) => !used.has(item.token));
  return extra ? [...firstOfKind, extra] : firstOfKind;
}

export async function getLandingPreviews(): Promise<LandingPreview[]> {
  try {
    return (await eligiblePreviews()).map((entry) => entry.preview);
  } catch {
    return [];
  }
}

export async function resolveLandingThumbnail(token: string) {
  return (await eligiblePreviews()).find((item) => item.token === token)?.path ?? null;
}
