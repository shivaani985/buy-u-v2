import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { test } from "node:test";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import ts from "typescript";
import { buildSellerAnalyticsCsv } from "../src/lib/analytics/seller-report.ts";
import { loadSellerAnalyticsDataset } from "../src/lib/analytics/seller-data.ts";
import {
  classifyAnalyticsListingType,
  filterAndSortAnalyticsListings,
  paginateAnalyticsListings,
} from "../src/lib/analytics/seller-listing-table.ts";
import {
  bucketSellerSalesTrend, computeSellerAnalytics, resolveSellerReportingWindow,
  resolveAnalyticsWindow, sanitizeCsvCell,
} from "../src/lib/analytics/metrics.ts";

const now = Date.parse("2026-11-28T01:11:00Z");
const time = (s) => `2026-11-${s}T01:00:00Z`;
const listing = (id, kind = "business") => ({ id, seller_id: "seller", title: "Same name", kind, status: "published", quantity: 4, reserved_quantity: 0 });
const order = (id, subtotal_sen, status = "completed", buyer_id = "buyer", paid_at = time(26)) => ({
  id, buyer_id, subtotal_sen, status, paid_at, seller_id: "seller", checkout_session_id: null,
  commission_sen: Math.round(subtotal_sen * 0.02), seller_net_sen: subtotal_sen - Math.round(subtotal_sen * 0.02),
});
const line = (id, order_id, listing_id, quantity, unit_sen, is_service = false) =>
  ({ id, order_id, listing_id, title_snapshot: "Same name", quantity, unit_sen, is_service });
const refund = (order_id, refund_amount_sen, status) => ({
  order_id, refund_amount_sen, status, commission_reversal_sen: Math.round(refund_amount_sen * 0.02),
  seller_deduction_sen: refund_amount_sen - Math.round(refund_amount_sen * 0.02),
});
const data = (orders = [], rest = {}) => ({
  orders, listings: [], orderItems: [], refunds: [], views: [], favourites: [], reviews: [], checkoutSessions: [],
  legacyPayments: orders.map((o) => ({ order_id: o.id, status: "paid", verified_at: o.paid_at })), ...rest,
});
const window = resolveSellerReportingWindow("30d", now);

test("seller cohort counts distinct orders and purchasers, physical quantities, and successful refunds", () => {
  const one = order("one", 5000);
  const two = order("two", 2000, "refunded");
  const svc = order("svc", 3000, "completed", "other");
  const invalid = { ...order("proof-wrong", 10000), checkout_session_id: "not-my-checkout" };
  const orders = [one, two, svc, one, order("expired", 10000, "expired"), invalid, { ...order("other-seller", 9999), seller_id: "other" }];
  const result = computeSellerAnalytics("seller", data(orders, {
    checkoutSessions: [{ id: "not-my-checkout", buyer_id: "different", status: "paid", payment_status: "paid", paid_at: time(26) }],
    listings: [listing("a"), listing("b"), listing("svc-list", "service"), listing("no-view"), listing("zero"), listing("unattributed"), { ...listing("private"), seller_id: "other" }],
    orderItems: [line("1", "one", "a", 1, 1000), line("2", "one", "a", 1, 1000), line("3", "one", "b", 1, 2000), line("4", "one", "unattributed", 1, 1000), line("5", "two", "a", 2, 1000), line("6", "svc", "svc-list", 2, 1500, true)],
    refunds: [refund("two", 2000, "succeeded"), refund("one", 1000, "succeeded"), refund("one", 900, "pending_execution"), refund("one", 400, "failed")],
    serviceRequests: [{ order_id: "svc", seller_id: "seller", status: "completed", created_at: time(25) }],
    views: [
      { listing_id: "a", viewer_id: "buyer", viewed_at: time(26) },
      { listing_id: "a", viewer_id: "buyer", viewed_at: time(25) },
      { listing_id: "a", viewer_id: "seller", viewed_at: time(25) },
      { listing_id: "zero", viewer_id: "buyer", viewed_at: time(25) },
      { listing_id: "unattributed", viewer_id: "buyer", viewed_at: time(27) },
      { listing_id: "no-view", viewer_id: null, viewed_at: time(25) },
    ],
  }), window);
  const stats = result.kpis;
  assert.deepEqual([
    stats.verifiedOrders, stats.completedOrders, stats.physicalUnitsPurchased, stats.paidServiceOrders, stats.completedServices,
    stats.grossSalesSen, stats.executedRefundsSen, stats.netSalesSen, stats.netCommissionSen, stats.netSellerEarningsSen, stats.averageOrderValueSen,
  ], [3, 2, 6, 1, 1, 10000, 3000, 7000, 140, 6860, 2333]);
  const row = (id) => result.listingPerformance.find((r) => r.id === id);
  assert.deepEqual([row("a").verifiedPaidOrders, row("a").ordersPerViewer, row("a").conversionPct, row("a").attributablePurchasers], [2, 2, 100, 1]);
  assert.equal(row("b").verifiedPaidOrders, 1);
  assert.equal(row("svc-list").physicalUnitsPurchased, null);
  assert.equal(row("no-view").ordersPerViewer, null);
  assert.equal(row("unattributed").conversionPct, null);
  assert.equal(row("zero").conversionPct, 0);
  assert.equal(row("private"), undefined);
  assert.equal(result.topByUnits.find((r) => r.listingId === "svc-list"), undefined);
  assert.ok(result.topByRevenue.some((r) => r.listingId === "a") && result.topByRevenue.some((r) => r.listingId === "b"));
  const csv = buildSellerAnalyticsCsv(result, window, "30d", now + 1);
  assert.match(csv, /30d,Sales,Average Order Value,RM 23\.33,/);
  assert.match(csv, /30d,Orders,Physical Units Purchased,6,/);
  assert.match(csv, /30d,Services,Verified Paid Service Orders,1,/);
  assert.match(csv, /30d,Report,Effective Reporting End,2026-11-28T01:11:00.000Z,/);
  assert.match(csv, /30d,Report,Generated At,2026-11-28T01:11:00.001Z,/);
  assert.equal(sanitizeCsvCell('=1,"x"'), `"'=1,""x"""`);
});

test("MYT is half-open with comparable periods and rejects invalid custom dates", () => {
  const start = Date.parse("2026-11-24T16:00:00Z");
  const custom = resolveSellerReportingWindow("custom", now, "2026-11-25", "2026-11-25");
  const day = 86_400_000;
  assert.deepEqual(custom, { key: "custom", startMs: start, endMs: start + day, prevStartMs: start - day, prevEndMs: start });
  const input = data([
    order("before", 100, "paid", "buyer", new Date(start - 1).toISOString()),
    order("start", 200, "paid", "buyer", new Date(start).toISOString()),
    order("last", 300, "paid", "buyer", new Date(start + day - 1).toISOString()),
    order("next", 400, "paid", "buyer", new Date(start + day).toISOString()),
  ]);
  const r = computeSellerAnalytics("seller", input, custom);
  assert.equal(r.kpis.verifiedOrders, 2);
  assert.equal(r.kpis.salesGrowthPct, 400);
  assert.equal(computeSellerAnalytics("seller", data(), window).kpis.averageOrderValueSen, null);
  for (const [s, e] of [[null, "2026-11-25"], ["2026-02-30", "2026-11-25"], ["2026-11-26", "2026-11-25"], ["2026-11-25T09:00:00", "2026-11-26"]]) {
    assert.equal(resolveSellerReportingWindow("custom", now, s, e), null);
  }
  const month = resolveSellerReportingWindow("this_month", Date.parse("2026-11-02T00:15+08:00") - day);
  assert.equal(month.startMs, Date.parse("2026-11-01T00:00+08:00"));
  assert.equal(month.startMs - month.prevStartMs, 15 * 60_000);
  assert.equal(resolveSellerReportingWindow("this_month", month.startMs).prevStartMs, null);
  const admin = resolveAnalyticsWindow("custom", now, "2026-11-25", "2026-11-25");
  assert.equal(admin.endMs, start + day - 1);
});

test("stable integer-sen allocation and explicit unattributed revenue", () => {
  const orders = [order("weights", 3), order("zero", 100), order("missing", 200), order("no-id", 80)];
  const r = computeSellerAnalytics("seller", data(orders, {
    listings: [listing("z"), listing("a")],
    orderItems: [line("2", "weights", "z", 1, 1), line("1", "weights", "a", 1, 1), line("3", "zero", "a", 1, 0), line("4", "no-id", null, 1, 80)],
  }), window);
  assert.deepEqual(r.topByRevenue.map((l) => [l.listingId, l.revenueSen]), [["a", 2], ["z", 1]]);
  assert.equal(r.unattributedRevenueSen, 380);
  assert.equal(r.topByRevenue.reduce((total, row) => total + row.revenueSen, 0) + r.unattributedRevenueSen, r.kpis.netSalesSen);
});

test("charts fill dates, preserve long-range totals and render seller zero accurately", () => {
  const trend = [{ day: "2026-11-20", orders: 1, salesSen: 0 }, { day: "2026-11-25", orders: 3, salesSen: 100 }];
  const buckets = bucketSellerSalesTrend(trend, resolveSellerReportingWindow("7d", now));
  assert.deepEqual(buckets.map((b) => b.orders), [0, 0, 0, 0, 3, 0, 0, 0]);
  const longer = bucketSellerSalesTrend(trend, resolveSellerReportingWindow("custom", now, "2025-01-01", "2026-12-01"));
  assert.ok(longer.length <= 93 && longer.some((b) => b.label.includes(" – ")));
  assert.equal(longer.reduce((sum, b) => sum + b.salesSen, 0), 100);
  assert.equal(longer.reduce((sum, b) => sum + b.orders, 0), 4);
  const source = readFileSync(new URL("../src/components/analytics/SimpleCharts.tsx", import.meta.url), "utf8");
  const { outputText } = ts.transpileModule(source, { compilerOptions: { module: ts.ModuleKind.CommonJS, jsx: ts.JsxEmit.ReactJSX } });
  const mod = { exports: {} };
  new Function("require", "exports", outputText)(createRequire(import.meta.url), mod.exports);
  const { TrendLineChart, HorizontalBarList } = mod.exports;
  const points = [{ label: "2026-11-25", value: 0, orders: 2 }];
  const currency = (sen) => `RM ${(sen / 100).toFixed(2)}`;
  const chart = (reporting) => renderToStaticMarkup(createElement(TrendLineChart, { reporting, points, valueFormatter: currency }));
  assert.match(chart(true), /Peak: RM 0\.00/);
  assert.match(chart(true), /2 verified paid orders/);
  assert.match(chart(false), /Peak: RM 0\.01/); // Existing Admin chart presentation.
  const items = [{ id: "a", label: "Same", value: 0 }, { id: "b", label: "Same", value: 100 }];
  assert.match(renderToStaticMarkup(createElement(HorizontalBarList, { items, valueFormatter: currency })), /width:0%/);
  assert.match(renderToStaticMarkup(createElement(HorizontalBarList, { items: [{ label: "Admin", value: 0 }], valueFormatter: currency })), /width:4%/);
});

test("seller reads paginate deterministically, scope relations and reject partial data", async () => {
  const calls = [];
  const tables = {
    listings: [...Array.from({ length: 251 }, (_, i) => ({ id: `l${i}`, seller_id: "seller" })), { id: "outside", seller_id: "other" }],
    orders: [{ id: "o", seller_id: "seller", checkout_session_id: "c", paid_at: time(26) }, { id: "outside", seller_id: "other" }],
    checkout_sessions: [{ id: "c" }, { id: "outside" }],
    order_items: [{ id: "i", order_id: "o" }, { id: "outside", order_id: "outside" }],
    listing_views: [{ listing_id: "outside" }],
  };
  const fixture = (fault) => ({ from(table) {
    let rows = tables[table] ?? [];
    const filters = [];
    const query = {
      select(_columns, options) { assert.equal(options.count, "exact"); return this; },
      eq(k, v) { filters.push([k, v]); rows = rows.filter((r) => r[k] === v); return this; },
      not(k) { rows = rows.filter((r) => r[k] != null); return this; },
      in(k, v) { filters.push([k, v]); rows = rows.filter((r) => v.includes(r[k])); return this; },
      order() { return this; },
      range(from, to) {
        calls.push({ table, from, filters });
        const page = { data: rows.slice(from, to + 1), error: null, count: rows.length };
        return Promise.resolve(fault?.(table, from, page) ?? page);
      },
    };
    return query;
  } });
  const dataset = await loadSellerAnalyticsDataset(fixture(), "seller");
  assert.equal(dataset.listings.length, 251);
  assert.deepEqual(dataset.orders.map((r) => r.id), ["o"]);
  assert.deepEqual(dataset.orderItems.map((r) => r.id), ["i"]);
  assert.deepEqual(dataset.checkoutSessions.map((r) => r.id), ["c"]);
  assert.equal(dataset.views.length, 0);
  assert.ok(calls.some((c) => c.table === "listings" && c.from === 250));
  assert.equal(calls.filter((c) => c.table === "listing_views").length, 3);
  assert.ok(calls.every((c) => c.filters.length > 0));
  assert.ok(!calls.some((c) => ["profiles", "reports", "service_requests"].includes(c.table)));
  for (const patch of [{ error: { code: "offline" } }, { data: [] }, { count: 252 }, { count: null }]) {
    const result = await loadSellerAnalyticsDataset(fixture((table, from, page) => table === "listings" && from === 250 ? { ...page, ...patch } : page), "seller");
    assert.equal(result, null);
  }
  assert.equal(await loadSellerAnalyticsDataset(null, "seller"), null);
  assert.equal(await loadSellerAnalyticsDataset(fixture((table, _from, page) => table === "checkout_sessions" ? { ...page, data: [], count: 0 } : page), "seller"), null);
});

test("SH05-B listing table classifies food separately, sorts N/A last, and paginates", () => {
  assert.equal(classifyAnalyticsListingType("business", true).key, "food");
  assert.equal(classifyAnalyticsListingType("business", false).key, "business");
  assert.equal(classifyAnalyticsListingType("preloved", false).key, "preloved");
  assert.equal(classifyAnalyticsListingType("pre_loved", false).key, "preloved");
  assert.equal(classifyAnalyticsListingType("service", false).key, "service");

  const rows = [
    { id: "svc", title: "Poster Design", kind: "service", status: "published", views: 3, uniqueViewers: 1, uniquePurchasers: 1, attributablePurchasers: 1, favourites: 0, physicalUnitsPurchased: null, verifiedPaidOrders: 2, revenueSen: 3000, conversionPct: 100, isFood: false, imageUrl: null },
    { id: "food", title: "Nasi Lemak", kind: "business", status: "published", views: 2, uniqueViewers: 2, uniquePurchasers: 2, attributablePurchasers: 2, favourites: 1, physicalUnitsPurchased: 10, verifiedPaidOrders: 2, revenueSen: 5000, conversionPct: 100, isFood: true, imageUrl: null },
    { id: "biz", title: "Cotton T-Shirt", kind: "business", status: "published", views: 1, uniqueViewers: 1, uniquePurchasers: 1, attributablePurchasers: 0, favourites: 1, physicalUnitsPurchased: 4, verifiedPaidOrders: 3, revenueSen: 8000, conversionPct: null, isFood: false, imageUrl: null },
  ];

  assert.deepEqual(filterAndSortAnalyticsListings(rows, { query: "", type: "food", sort: "revenue_desc" }).map((r) => r.id), ["food"]);
  assert.deepEqual(filterAndSortAnalyticsListings(rows, { query: "", type: "business", sort: "revenue_desc" }).map((r) => r.id), ["biz"]);
  assert.deepEqual(filterAndSortAnalyticsListings(rows, { query: "", type: "all", sort: "units_desc" }).map((r) => r.id), ["food", "biz", "svc"]);
  assert.deepEqual(filterAndSortAnalyticsListings(rows, { query: "", type: "all", sort: "conversion_desc" }).map((r) => r.id), ["food", "svc", "biz"]);

  const p1 = paginateAnalyticsListings(Array.from({ length: 12 }, (_, i) => i), 1, 10);
  const p2 = paginateAnalyticsListings(Array.from({ length: 12 }, (_, i) => i), 2, 10);
  assert.deepEqual([p1.startItem, p1.endItem, p1.totalPages, p2.startItem, p2.endItem], [1, 10, 2, 11, 12]);
});
