import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { test } from "node:test";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import ts from "typescript";
import * as validations from "../src/lib/disputes/validation.ts";
import * as pagination from "../src/lib/orders/read.ts";
import * as adminPagination from "../src/lib/admin/pagination.ts";
import * as media from "../src/lib/orders/service-attachments.ts";

const require = createRequire(import.meta.url);
function load(path, dependencies) {
  const source = readFileSync(new URL(`../${path}`, import.meta.url), "utf8");
  const { outputText } = ts.transpileModule(source, { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, jsx: ts.JsxEmit.ReactJSX, esModuleInterop: true } });
  const exports = {};
  new Function("require", "exports", outputText)((key) => dependencies[key] ?? require(key), exports);
  return exports;
}

const { getSellerDisputeEarningsDisplay: earnings, getDisputeRefundStatus: refundStatus, isCurrentDisputeSettlement, formatDisputeDate } = validations;
const settledAt = "2026-11-27T17:00:00Z";
const originalDeadline = "2026-11-30T12:00:00Z";
const now = Date.parse(settledAt);
const partial = {
  status: "resolved", orderStatus: "completed", sellerNetSen: 9800, resolutionType: "partial_refund", refundAmountSen: 2000,
  refundExecutionStatus: "executed", refund: { status: "succeeded", amountSen: 2000, sellerDeductionSen: 1960 },
  completedAt: "2026-11-23T12:00:00Z", protectionExpiresAt: originalDeadline, disputeSettledAt: settledAt,
};

test("dispute earnings use posted deductions, preserve deadlines and account for allocations", () => {
  assert.deepEqual([earnings(partial, now).amountSen, earnings(partial, now).label, earnings(partial, now).availableSen], [7840, "Earnings Hold Ended", null]);
  const orderDetail = { ...partial, adjustedNetSen: 7840, allocatedSen: 6000, paymentVerified: true };
  assert.equal(earnings(orderDetail, now).availableSen, 1840);
  assert.equal(earnings({ ...orderDetail, allocatedSen: 7840 }, now).availableSen, 0);
  assert.equal(earnings({ ...orderDetail, paymentVerified: false }, now).availableSen, null);
  assert.equal(earnings({ ...orderDetail, hasActiveDispute: true }, now).availableSen, null);
  assert.equal(earnings({ ...orderDetail, adjustedNetSen: 9800 }, now).amountSen, null);
  assert.equal(earnings({ ...partial, refund: { status: "succeeded" } }, now).amountSen, null);
  assert.equal(earnings({ ...partial, refund: null }, now).amountSen, null);
  assert.equal(refundStatus("executed", partial.refund, 2500), "Refund Status Unavailable");
  assert.equal(earnings({ ...partial, disputeSettledAt: null }, now).label, "In Buyer Protection");
  assert.equal(earnings({ ...partial, disputeSettledAt: null }, Date.parse(originalDeadline)).label, "Earnings Hold Ended");
  const full = { ...partial, orderStatus: "refunded", resolutionType: "full_refund" };
  assert.equal(earnings(full, now).amountSen, 0);
  assert.equal(earnings(full, now).label, "Fully Refunded");
  const release = { ...partial, resolutionType: "release_to_seller", refund: null, refundExecutionStatus: "not_applicable" };
  assert.equal(earnings(release, now).label, "Earnings Hold Ended");
  assert.equal(earnings({ ...release, orderStatus: "handed_over", disputeSettledAt: null }, now).label, "Pending Settlement");
  assert.equal(isCurrentDisputeSettlement("release_to_seller", settledAt, null, settledAt), true);
  assert.equal(isCurrentDisputeSettlement("release_to_seller", "2026-11-20T00:00:00Z", null, settledAt), false);
  assert.equal(isCurrentDisputeSettlement("partial_refund", "2026-11-26T00:00:00Z", settledAt, settledAt), true);
  assert.match(formatDisputeDate(settledAt), /28 Nov 2026/);
  assert.equal(formatDisputeDate(null), null);
});

test("open/review and unresolved refunds stay frozen, including retries and inconsistent indicators", () => {
  for (const status of ["open", "under_review"]) assert.equal(earnings({ ...partial, status }, now).label, "Earnings Frozen");
  for (const [execution, status, label] of [
    ["pending_execution", "pending_execution", "Refund Approved — Pending Execution"],
    ["pending_execution", "processing", "Refund Processing"], ["failed", "processing", "Refund Processing"],
    ["failed", "failed", "Refund Execution Failed"], ["failed", "reconciliation_required", "Refund Under Reconciliation"],
    ["executed", "failed", "Refund Status Unavailable"], ["pending_execution", "succeeded", "Refund Status Unavailable"],
  ]) {
    assert.equal(refundStatus(execution, { status }), label);
    assert.equal(earnings({ ...partial, refundExecutionStatus: execution, refund: { status } }, now).label, "Earnings Frozen");
  }
});

test("seller retrieval includes older cases, paginates, isolates ownership and rejects incomplete related reads", async () => {
  const owned = Array.from({ length: 503 }, (_, i) => ({ id: `case${i}`, order_id: i === 502 ? "old" : "new", reporter_role: i % 2 ? "buyer" : "seller", status: i === 502 ? "open" : "resolved" }));
  owned[0].resolution_type = "partial_refund";
  const tables = {
    order_disputes: [...owned, { id: "unrelated", order_id: "private" }],
    orders: [{ id: "new", seller_id: "seller", buyer_id: "buyer" }, ...Array.from({ length: 100 }, (_, i) => ({ id: `newer-${i}`, seller_id: "seller", buyer_id: "buyer" })), { id: "old", seller_id: "seller", buyer_id: "buyer" }, { id: "private", seller_id: "other" }],
    order_items: [{ id: "i0", order_id: "new" }, { id: "i1", order_id: "old" }, { id: "private-item", order_id: "private" }],
    public_profiles: [{ id: "buyer", display_name: "Buyer" }],
  };
  let failure;
  const reads = [];
  const db = { from(table) {
    let records = tables[table] ?? [];
    return {
      select(_projection, options) { assert.equal(options.count, "exact"); return this; },
      eq(key, value) {
        if (key === "orders.seller_id") records = records.filter((d) => tables.orders.some((o) => o.id === d.order_id && o.seller_id === value));
        else records = records.filter((r) => r[key] === value);
        return this;
      },
      in(key, ids) { records = records.filter((r) => ids.includes(r[key])); return this; },
      order() { return this; },
      async range(start, end) {
        reads.push([table, start]);
        if (failure === table) return { data: null, error: { message: "fixture query failed" }, count: null };
        if (failure === "short" && start === 500) return { data: records.slice(500, 502), error: null, count: records.length };
        return { data: records.slice(start, end + 1), error: null, count: records.length };
      },
    };
  } };
  const { getSellerDisputesData } = load("src/lib/disputes/data.ts", {
    "@/lib/orders/read": pagination, "@/lib/admin/pagination": adminPagination,
    "@/lib/disputes/validation": validations,
    "@/lib/orders/item-context": { loadOrderItemMediaContext: () => ({}), resolveOrderItemImageWithContext: () => null },
    "@/lib/seller/validation": { evaluateSellerEligibility: () => ({ eligible: true }) },
    "@/lib/supabase/env": { getPublicSupabaseEnv: () => ({ url: "fixture" }) },
    "@/lib/supabase/server": { createSupabaseServerClient: () => db },
    "@/lib/supabase/service": { getServerServiceClient: () => { throw new Error("seller retrieval must not elevate"); } },
  });
  const session = { profile: { id: "seller" } };
  const success = await getSellerDisputesData(session);
  assert.equal(success.disputes.length, 503);
  assert.deepEqual(success.disputes.filter((d) => d.status === "open").map((d) => [d.orderId, d.reporterRole]), [["old", "seller"]]);
  assert.ok(success.disputes.some((d) => d.reporterRole === "buyer"));
  assert.ok(reads.some(([table, offset]) => table === "order_disputes" && offset === 500));
  for (failure of ["short", "order_items", "orders", "order_refunds", "public_profiles"]) {
    assert.ok((await getSellerDisputesData(session)).error, failure);
  }
});

test("evidence route keeps staged/removed files private and fails closed on quota and file checks", async () => {
  const orderId = "11111111-1111-4111-8111-111111111111", buyer = "22222222-2222-4222-8222-222222222222";
  const seller = "33333333-3333-4333-8333-333333333333", admin = "44444444-4444-4444-8444-444444444444";
  let actor = seller, submitted = false, quotaError = false, count = 0, uploads = 0;
  const { GET, POST } = load("src/app/api/disputes/evidence/route.ts", {
    "next/server": require("next/server"), "@/lib/disputes/validation": validations, "@/lib/orders/service-attachments": media,
    "@/lib/supabase/server": { getSessionSummary: () => ({ isAuthenticated: true, isEmailVerified: true, isActiveAdmin: actor === admin, profile: { id: actor, status: "active" } }) },
    "@/lib/supabase/service": { getServerServiceClient: () => ({
      from: (table) => ({ select() { return this; }, eq() { return this; }, contains() { return this; },
        maybeSingle: () => ({ data: { id: orderId, buyer_id: buyer, seller_id: seller } }),
        limit: () => ({ data: table === "order_disputes" && submitted ? [{ id: "case" }] : [] }),
      }),
      storage: { from: () => ({
        list: () => ({ data: quotaError ? null : Array.from({ length: count }), error: quotaError ? { message: "fixture" } : null }),
        createSignedUrl: () => ({ data: { signedUrl: "https://fixture.invalid/evidence" } }),
        upload: () => { uploads += 1; return { error: null }; },
      }) },
    }) },
  });
  const request = () => ({ nextUrl: new URL(`https://fixture.invalid/api/disputes/evidence?${new URLSearchParams({ orderId, path: `${seller}/${orderId}/fixture.jpg` })}`) });
  assert.equal((await GET(request())).status, 302);
  actor = buyer;
  assert.equal((await GET(request())).status, 404);
  actor = admin;
  assert.equal((await GET(request())).status, 404);
  submitted = true;
  assert.equal((await GET(request())).status, 302);
  actor = buyer;
  assert.equal((await GET(request())).headers.get("cache-control"), "private, no-store");
  submitted = false;
  assert.equal((await GET(request())).status, 404);
  actor = orderId;
  assert.equal((await GET(request())).status, 403);
  actor = seller;
  const post = (bytes) => {
    const form = new FormData();
    form.append("orderId", orderId);
    form.append("file", new File([bytes], "fixture.jpg", { type: "image/jpeg" }));
    return POST({ formData: async () => form });
  };
  const jpeg = Uint8Array.from([255, 216, 255, 0, 0, 0, 0, 0, 0, 0, 0, 0]);
  assert.equal((await post("plain text fixture")).status, 400);
  quotaError = true;
  assert.equal((await post(jpeg)).status, 503);
  quotaError = false;
  count = 5;
  assert.equal((await post(jpeg)).status, 400);
  count = 4;
  assert.equal((await post(jpeg)).status, 200);
  assert.equal(uploads, 1);
});

test("evidence upload blocks submit through failure, retry, and removal", async (t) => {
  let cursor = 0;
  const state = [];
  const hooks = {
    useState(initial) {
      const index = cursor++;
      if (!(index in state)) state[index] = initial;
      return [state[index], (next) => { state[index] = next; }];
    },
    useRef(initial) {
      const index = cursor++;
      return state[index] ??= { current: initial };
    },
  };
  const { DisputeEvidenceUploader, useEvidenceSubmission: submissionGate } = load("src/components/disputes/DisputeEvidenceUploader.tsx", {
    react: hooks, "@/lib/disputes/validation": validations,
  });
  let items = [{ path: "previous", previewUrl: "/previous", submitted: true }];
  let response;
  t.mock.method(globalThis, "fetch", () => new Promise((resolve) => { response = resolve; }));
  const render = () => {
    cursor = 0;
    const gate = submissionGate();
    const tree = DisputeEvidenceUploader({ orderId: "order", items, onChange: (next) => { items = next; }, onBlockedChange: gate.onBlockedChange, disabled: gate.busy });
    const nodes = [];
    function visit(node) {
      if (Array.isArray(node)) node.forEach(visit);
      else if (node?.props) { nodes.push(node); visit(node.props.children); }
    }
    visit(tree);
    return { gate, nodes };
  };
  const file = new File([new Uint8Array(12)], "fixture.jpg", { type: "image/jpeg" });
  const select = () => render().nodes.find((node) => node.type === "input").props.onChange({ target: { files: [file] } });
  const pause = () => new Promise(setImmediate);
  select();
  assert.equal(render().gate.start(), false);
  assert.ok(render().nodes.some((node) => node.props.role === "status" && node.props.children === "Uploading evidence…"));
  response(Response.json({ error: "Temporary fixture failure" }, { status: 503 }));
  await pause();
  assert.equal(render().gate.start(), false);
  render().nodes.find((node) => node.props.children === "Retry failed uploads").props.onClick();
  response(Response.json({ ok: true, path: "new", previewUrl: "/new" }));
  await pause();
  assert.deepEqual(items.map((item) => [item.path, item.submitted ?? false]), [["previous", true], ["new", false]]);
  const completed = render().gate;
  assert.equal(completed.start(), true);
  assert.equal(completed.start(), false);
  completed.finish();
  select();
  response(Response.json({ error: "Fixture failure" }, { status: 503 }));
  await pause();
  render().nodes.find((node) => node.props.children === "Remove failed photo").props.onClick();
  assert.equal(render().gate.start(), true);
});

test("Overview distinguishes a complete case count from a failed read", () => {
  const { NeedsAttentionPanel } = load("src/components/seller/dashboard/NeedsAttentionPanel.tsx", {
    "next/link": ({ children, href }) => createElement("a", { href }, children),
  });
  const view = (count) => renderToStaticMarkup(createElement(NeedsAttentionPanel, { inProgressOrderCount: 0, outOfStockCount: 0, openDisputesCount: count, unresolvedDisputesCount: count }));
  assert.match(view(1), /Open disputes/);
  assert.doesNotMatch(view(1), /All caught up/);
  assert.match(view(0), /All caught up/);
  assert.match(view(null), /Unavailable/);
  assert.doesNotMatch(view(null), /All caught up/);
});

test("SH06-B view helpers compute counts, filter/paginate, project authoritative financials, and dedupe evidence", async () => {
  const viewMod = await import("../src/lib/disputes/seller-disputes-view.ts");
  const now = Date.parse("2026-11-28T03:00:00Z");
  const base = {
    id: "d1", disputeCode: "DSP-2611-D1E33C", orderId: "o1", orderCode: "BU-2611-A47F40",
    orderStatus: "completed", buyerName: "Demo UMS Staff", subtotalSen: 1000, commissionSen: 20, sellerNetSen: 980,
    completedAt: "2026-11-27T01:00:00Z", protectionExpiresAt: null, disputeSettledAt: "2026-11-27T02:00:00Z",
    completionMethod: "admin_resolve", collectionAreaName: "Cafe UMSKAL", isServiceOrder: false,
    reason: "Damaged", reasonCode: "damaged_item", description: "Damaged box", reporterRole: "buyer",
    customReason: null, reportEvidence: [{ path: "o1/b/1.jpg", url: "/api/disputes/evidence?path=1" }],
    buyerResponse: null, buyerEvidence: [], buyerRespondedAt: null, previousOrderStatus: "paid",
    sellerResponse: "Packed well", sellerEvidence: [{ path: "o1/s/1.jpg", url: "/api/disputes/evidence?path=2" }, { path: "o1/b/1.jpg", url: "/api/disputes/evidence?path=1" }],
    sellerRespondedAt: "2026-11-27T01:30:00Z", status: "resolved", underReviewAt: "2026-11-27T01:40:00Z",
    resolutionType: "partial_refund", resolutionExplanation: "Partial refund approved.",
    refundAmountSen: 400, refundExecutionStatus: "executed", refundReference: "SIM-1",
    refund: { status: "succeeded", amountSen: 400, commissionReversalSen: 8, sellerDeductionSen: 392, completedAt: "2026-11-27T02:00:00Z" },
    resolvedAt: "2026-11-27T01:55:00Z", createdAt: "2026-11-27T01:10:00Z",
    items: [{ id: "i1", title: "Pizza", quantity: 1, unitSen: 1000, imageUrl: null, isService: false, serviceMode: null, serviceRequirements: null, serviceAttachmentPaths: [] }],
  };
  const openCase = { ...base, id: "d2", disputeCode: "DSP-2611-4AA5E9", orderCode: "BU-2611-A26AF0", status: "open", resolutionType: null, refundExecutionStatus: "not_applicable", refund: null, disputeSettledAt: null, createdAt: "2026-11-27T04:00:00Z", reporterRole: "seller" };

  assert.deepEqual(viewMod.computeDisputeStatusCounts([base, openCase]), { all: 2, open: 1, under_review: 0, resolved: 1 });
  assert.deepEqual(viewMod.filterAndSortSellerDisputes([base, openCase], { status: "all", reporter: "seller", query: "A26AF0", sort: "newest" }).map((d) => d.id), ["d2"]);
  assert.deepEqual(viewMod.filterAndSortSellerDisputes([base, openCase], { status: "all", reporter: "all", query: "", sort: "oldest" }).map((d) => d.id), ["d1", "d2"]);

  const partial = viewMod.buildSellerDisputeFinancialProjection(base, now);
  assert.deepEqual([partial.adjustedCommissionSen, partial.adjustedSellerNetSen, partial.settlementLabel], [12, 588, "Partial Refund Completed"]);
  const missingDeduction = viewMod.buildSellerDisputeFinancialProjection({ ...base, refund: { ...base.refund, sellerDeductionSen: null } }, now);
  assert.equal(missingDeduction.adjustedSellerNetSen, null);

  const ev = viewMod.getSubmittedEvidenceSummary(base);
  assert.equal(ev.totalCount, 2);
  const p = viewMod.paginateSellerDisputes(Array.from({ length: 11 }, (_, i) => i), 2, 6);
  assert.deepEqual([p.startItem, p.endItem, p.totalPages], [7, 11, 2]);
});
