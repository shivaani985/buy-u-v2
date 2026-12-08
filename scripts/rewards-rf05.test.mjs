import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdtempSync, readFileSync, realpathSync, rmSync } from "node:fs";
import { registerHooks } from "node:module";
import { tmpdir } from "node:os";
import { basename, dirname, join, resolve } from "node:path";
import { test } from "node:test";

registerHooks({
  resolve(specifier, context, next) {
    if (specifier.startsWith("@/")) {
      return next(new URL("../src/" + specifier.slice(2) + ".ts", import.meta.url).href, context);
    }
    if (specifier === "next/headers") return next("next/headers.js", context);
    if (specifier === "./env" && context.parentURL?.endsWith("/supabase/service.ts")) {
      return next("./env.ts", context);
    }
    return next(specifier, context);
  },
});

const { fetchToyyibPayBillTransactions, releaseReservedCouponIfNonpaymentConclusive } =
  await import("../src/lib/payments/toyyibpay-server.ts");

Object.assign(process.env, {
  NEXT_PUBLIC_SUPABASE_URL: "http://127.0.0.1:65431",
  NEXT_PUBLIC_SUPABASE_ANON_KEY: "rf05-fixture-public",
  SUPABASE_SERVICE_ROLE_KEY: "rf05-fixture-service",
  TOYYIBPAY_SANDBOX_SECRET_KEY: "rf05-fixture-secret",
  TOYYIBPAY_SANDBOX_CATEGORY_CODE: "rf05-fixture-category",
});

const billCode = "test-bill";
const checkoutCode = "TEST-RF05";
const expiredCheckout = {
  checkoutSessionId: "10000000-0000-4000-8000-000000000005",
  checkoutCode, billCode, billState: "ready", paymentDeadline: "2026-12-01T00:00:00Z",
};
const inactive = { status: "success", result: "Bill status changed to inactive" };
const alreadyInactive = { status: "failed", result: "Bill is inactive" };
const failed = {
  billCode, billExternalReferenceNo: checkoutCode, billpaymentStatus: "3",
  billpaymentAmount: "10.00", billpaymentInvoiceNo: "TP-FIXTURE",
};

function provider(t, { transactions = [], finality = inactive } = {}) {
  const calls = [];
  t.mock.method(globalThis, "fetch", async (input, options) => {
    const url = new URL(typeof input === "string" ? input : input.url);
    calls.push(url.pathname);
    switch (url.pathname) {
      case "/index.php/api/inactiveBill":
        assert.equal(url.origin, "https://dev.toyyibpay.com");
        return Response.json(finality);
      case "/index.php/api/getBillTransactions":
        assert.equal(url.origin, "https://dev.toyyibpay.com");
        assert.equal(new URLSearchParams(options.body).get("billCode"), billCode);
        assert.equal(new URLSearchParams(options.body).has("billpaymentStatus"), false);
        if (transactions instanceof Error) throw transactions;
        return transactions instanceof Response ? transactions : Response.json(transactions);
      case "/rest/v1/rpc/release_reserved_coupon_after_nonpayment_atomic":
        assert.equal(url.origin, "http://127.0.0.1:65431");
        assert.equal(JSON.parse(options.body).p_evidence_type, "provider_bill_final_nonpayment");
        return Response.json("released_available");
      default:
        throw Error("Unexpected fixture request " + url.pathname);
    }
  });
  return calls;
}

for (const [name, transactions, finality] of [
  ["fresh empty array after confirmed deactivation", [], inactive],
  ["known failed transaction after already-inactive acknowledgement", [failed], alreadyInactive],
  ["documented transaction shape without billCode", [{ ...failed, billCode: undefined }], inactive],
]) {
  test("RF05-T01 releases on " + name, async (t) => {
    const calls = provider(t, { transactions, finality });
    assert.deepEqual(await releaseReservedCouponIfNonpaymentConclusive(expiredCheckout),
      { released: true, outcome: "released_available" });
    assert.deepEqual(calls, [
      "/index.php/api/inactiveBill", "/index.php/api/getBillTransactions",
      "/rest/v1/rpc/release_reserved_coupon_after_nonpayment_atomic",
    ]);
  });
}

for (const [name, transactions] of [
  ["T02 pending status 2", [{ ...failed, billpaymentStatus: "2" }]],
  ["T02 pending status 4 beside a failed attempt", [{ ...failed, billpaymentStatus: "4" }, failed]],
  ["T03 success beside a failed attempt", [failed, { ...failed, billpaymentStatus: "1" }]],
  ["T04 provider object with HTTP 200", { status: "success", transactions: [] }],
  ["T04 provider error with HTTP 200", { error: "Bill unavailable" }],
  ["T04 provider null with HTTP 200", null],
  ["T05 null and primitive records mixed with a failed transaction", [null, "bad", failed]],
  ["T05 failed transaction with no invoice or amount", [{ ...failed, billpaymentInvoiceNo: "", billpaymentAmount: undefined }]],
  ["T06 network error", new TypeError("Fixture network failure")],
  ["T06 provider HTTP error", new Response("Fixture outage", { status: 503 })],
  ["T06 invalid JSON", new Response("<html>Provider error</html>")],
  ["T07 unknown status", [{ ...failed, billpaymentStatus: "9" }]],
  ["T07 contradictory bill", [{ ...failed, billCode: "other-bill" }]],
  ["T07 contradictory checkout reference", [{ ...failed, billExternalReferenceNo: "OTHER" }]],
  ["T07 contradictory invoice amounts", [failed, { ...failed, billpaymentAmount: "11.00" }]],
  ["T07 truncated history at provider limit", Array(5000).fill(failed)],
]) {
  test("RF05-" + name + " retains without calling release", async (t) => {
    const calls = provider(t, { transactions });
    assert.equal((await releaseReservedCouponIfNonpaymentConclusive(expiredCheckout)).released, false);
    assert.deepEqual(calls, ["/index.php/api/inactiveBill", "/index.php/api/getBillTransactions"]);
  });
}

for (const finality of [
  { status: "success" },
  { status: "success", result: "Bill has pending transaction process" },
  { status: "failed", result: "Bill is inactive in another account" },
  [inactive, { status: "failed", result: "Bill has pending transaction process" }],
]) {
  test("RF05-T07 rejects unconfirmed or contradictory deactivation " + JSON.stringify(finality), async (t) => {
    const calls = provider(t, { finality });
    assert.equal((await releaseReservedCouponIfNonpaymentConclusive(expiredCheckout)).released, false);
    assert.deepEqual(calls, ["/index.php/api/inactiveBill"]);
  });
}

test("RF05-T13 ordinary verification retains the existing response contract", async (t) => {
  provider(t, { transactions: [null, { ...failed, billCode: undefined, billpaymentStatus: "1" }] });
  assert.deepEqual(await fetchToyyibPayBillTransactions(billCode), [{ ...failed, billpaymentStatus: "1" }]);
});

test("RF05-T14 runner defaults to the current tasks, bounds opt-in, and logs success and failure", () => {
  const temporaryRoot = realpathSync(tmpdir());
  const directory = mkdtempSync(join(temporaryRoot, "buyu-rf05-"));
  const workerLog = join(directory, "Buy-U", "logs", "rewards-worker.jsonl");
  const fixture = `
    import assert from 'node:assert/strict';
    globalThis.fetch = async (url, init) => {
      assert.equal(url, 'http://localhost:3000/api/internal/rewards-worker');
      assert.equal(init.headers.Authorization, 'Bearer rf05-runner-synthetic-secret');
      const request = JSON.parse(init.body);
      const enabled = process.env.BUYU_RF05_RESERVATIONS === '1';
      assert.deepEqual(request, enabled
        ? {tasks:['points','expiry','health','reservations'],reservationsLimit:1}
        : {tasks:['points','expiry','health']});
      const failure = process.env.RF05_TEST_FAILURE === '1';
      return Response.json({ok:!failure, ranAt:new Date().toISOString(),
        points:{status:'ok',errors:0,busy:0,processed:0}, expiry:{status:'ok',expired_count:0},
        health:{stale_reservations_over_24h:1,unresolved_late_payment_reviews:0},
        reservations:{checked:1,retained:1,released:0,errors:failure?1:0}});
    };
  `;
  try {
    for (const [enabled, failure] of [["0", "0"], ["1", "0"], ["1", "1"]]) {
      const windowsScriptHost = process.platform === "win32";
      const runner = resolve("scripts/run-rewards-local-worker.cjs");
      const launcher = windowsScriptHost ? join(process.env.SystemRoot, "System32", "wscript.exe") : process.execPath;
      const args = windowsScriptHost
        ? ["//B", "//NoLogo", resolve("scripts/run-rewards-local-worker-silent.vbs"), process.execPath, runner]
        : [runner];
      const child = spawnSync(launcher, args, {
        env: { ...process.env, LOCALAPPDATA: directory, NEXT_PUBLIC_SUPABASE_URL: "https://duwwlcpdidrxkixvflag.supabase.co",
          REWARDS_WORKER_SECRET: "rf05-runner-synthetic-secret", BUYU_RF05_RESERVATIONS: enabled, RF05_TEST_FAILURE: failure,
          NODE_OPTIONS: "--import=data:text/javascript," + encodeURIComponent(fixture) },
        encoding: "utf8", windowsHide: true, timeout: 15000,
      });
      assert.ifError(child.error);
      assert.equal(child.status, Number(failure), child.stderr);
      const last = JSON.parse(readFileSync(workerLog, "utf8").trim().split("\n").at(-1));
      assert.equal(last.status, failure === "1" ? "failed" : "ok");
      assert.equal(Boolean(last.reservations), enabled === "1" && failure === "0");
      assert.doesNotMatch(JSON.stringify(last), /rf05-runner-synthetic-secret/);
    }
  } finally {
    const fixtureRoot = realpathSync(directory);
    assert.equal(dirname(fixtureRoot), temporaryRoot);
    assert.match(basename(fixtureRoot), /^buyu-rf05-[a-z0-9]+$/i);
    rmSync(fixtureRoot, { recursive: true, force: true, maxRetries: 3, retryDelay: 100 });
  }
});
