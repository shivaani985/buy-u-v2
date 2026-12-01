import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import ts from "typescript";
import { guestRouteAccess } from "../src/lib/landing-access.ts";
import { foodAvailability } from "../src/lib/food.ts";

test("guest access covers member routes and only the intended API exceptions", () => {
  for (const path of ["/marketplace", "/listing/item.jpg", "/listings", "/store/member",
    "/cart", "/checkout", "/orders/order", "/messages", "/notifications", "/account",
    "/free-items", "/requests", "/services", "/favourites", "/sell", "/seller/hub", "/%6Frders"]) {
    assert.equal(guestRouteAccess(path), "member", path);
  }
  for (const path of ["/api/disputes/evidence", "/api/member-avatar/member", "/api/landing-preview/invalid",
    "/api/payments/toyyibpay/verify", "/api/payments/toyyibpay/callback/other"]) {
    assert.equal(guestRouteAccess(path), "api", path);
  }
  for (const path of ["/", "/login", "/register", "/auth/callback", "/admin/login",
    "/api/payments/toyyibpay/callback", "/api/landing-preview/" + "a".repeat(64)]) {
    assert.equal(guestRouteAccess(path), "public", path);
  }
  assert.equal(guestRouteAccess("/admin/financials"), "admin");
});

const seller = "aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa";
const closedSeller = "bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb";
const makeListing = (id, kind, overrides = {}) => ({
  id, kind, title: id, seller_id: seller, status: "published", price_sen: 800,
  quantity: 3, reserved_quantity: 0, image_paths: [seller + "/" + id + ".webp"], ...overrides,
});

function createPreviewReader(tables) {
  const source = readFileSync(new URL("../src/lib/landing-preview.ts", import.meta.url), "utf8");
  const compiled = ts.transpileModule(source, {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
  }).outputText;
  const fixtures = {
    "server-only": {},
    "@/lib/food": { foodAvailability },
    "@/lib/supabase/service": { getServerServiceClient: () => tables && {
      from(name) {
        let rows = tables[name];
        const query = {
          select: () => query,
          eq(column, value) { rows = rows?.filter((row) => row[column] === value); return query; },
          in(column, values) { rows = rows?.filter((row) => values.includes(row[column])); return query; },
          order: () => query,
          limit(count) { rows = rows?.slice(0, count); return query; },
          then(resolve) { resolve({ data: rows, error: rows ? null : new Error("Fixture read failed") }); },
        };
        return query;
      },
    } },
  };
  const exports = {};
  new Function("exports", "require", compiled)(exports, (name) => {
    if (name === "node:crypto") return { createHash };
    assert.ok(name in fixtures, name);
    return fixtures[name];
  });
  return exports;
}

test("preview exposes up to four eligible listings and resolves only their thumbnails", async () => {
  const reader = createPreviewReader({
    listings: [
      makeListing("Draft", "business", { status: "draft" }),
      makeListing("Private", "business", { image_paths: ["https://private.example/image.png"] }),
      makeListing("Closed", "business", { seller_id: closedSeller }),
      makeListing("Unlisted seller", "business", { seller_id: "cccccccc-cccc-cccc-cccc-cccccccccccc" }),
      makeListing("Sold out", "business", { reserved_quantity: 3 }),
      makeListing("Business", "business", { has_variants: true }),
      makeListing("Packaged", "business", { is_food: true, packaged_food_acknowledged: true }),
      makeListing("Extra", "business"),
      makeListing("Pre-loved", "pre_loved"),
      makeListing("Paused", "service", { accepting_requests: false }),
      makeListing("Service", "service", { accepting_requests: true }),
    ],
    profiles: [{ id: seller, status: "active", university_role: "student" },
      { id: closedSeller, status: "active", university_role: "student" }],
    storefronts: [{ seller_id: closedSeller, is_open: false }],
    listing_variants: [
      { active: true, listing_id: "Business", price_sen: 200, quantity: 1, reserved_quantity: 1 },
      { active: true, listing_id: "Business", price_sen: 500, quantity: 2 },
      { active: true, listing_id: "Business", price_sen: 650, quantity: 2 },
    ],
  });
  const previews = await reader.getLandingPreviews();
  assert.deepEqual(previews.map(({ title }) => title), ["Business", "Pre-loved", "Service", "Packaged"]);
  assert.equal(previews[0].priceSen, 500);
  assert.equal(previews[0].fromPrice, true);
  for (const preview of previews) {
    assert.deepEqual(Object.keys(preview).sort(), ["category", "fromPrice", "image", "priceSen", "title"]);
    assert.match(preview.image, /^\/api\/landing-preview\/[0-9a-f]{64}$/);
  }
  assert.equal(await reader.resolveLandingThumbnail(previews[0].image.split("/").at(-1)), seller + "/Business.webp");
  assert.equal(await reader.resolveLandingThumbnail("0".repeat(64)), null);
  assert.deepEqual(await createPreviewReader(null).getLandingPreviews(), []);
  assert.deepEqual(await createPreviewReader({}).getLandingPreviews(), []);
});
