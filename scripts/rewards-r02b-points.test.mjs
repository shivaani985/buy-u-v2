import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { test } from "node:test";

const sql = (suffix) => readFileSync(new URL("../docs/sql/rewards-r02b-points" + suffix + ".sql", import.meta.url), "utf8").replaceAll("\r\n", "\n");
const standalone = sql("");
const verifier = sql(".verify");
const hostedVerifier = sql(".ddl.verify");
const hostedCleanup = sql(".ddl.cleanup");
const rollback = sql(".rollback");
const body = (file) => file.match(/^-- BEGIN MIGRATION BODY\n([\s\S]*?)^-- END MIGRATION BODY$/m)?.[1];
const rules = standalone.match(/SELECT 1, (\d+), (\d+), (\d+), (\d+), (\d+), (\d+);/);
assert.ok(rules);
const [verification, buyerPoints, sellerPoints, minimum, buyerCap, sellerCap] = rules.slice(1).map(Number);

test("static: migration parity, default-disabled prerequisites and atomic wrappers", (t) => {
  assert.ok(body(standalone));
  assert.equal(body(verifier), body(standalone));
  assert.match(standalone, /^BEGIN;$/m);
  assert.match(standalone.trimEnd(), /COMMIT;$/);
  assert.match(verifier.trimEnd(), /ROLLBACK;$/);
  assert.match(rollback.trimEnd(), /COMMIT;$/);
  assert.doesNotMatch(body(standalone), /CREATE\s+VIEW|CREATE\s+TABLE|CREATE\s+TRIGGER|CREATE\s+OR\s+REPLACE|cron\.|SECURITY\s+DEFINER|INSERT\s+INTO\s+public\./i);
  assert.match(standalone, /points_capture IS FALSE AND coupon_issuance IS FALSE/);
  assert.match(standalone, /REVOKE ALL ON FUNCTION[\s\S]*FROM PUBLIC, anon, authenticated, service_role/);
  assert.doesNotMatch(rollback, /\bCASCADE\b|DROP TABLE|DELETE FROM|TRUNCATE/i);
  assert.match(rollback, /activation or points history exists/);
  t.diagnostic("migration body SHA-256 " + createHash("sha256").update(body(standalone)).digest("hex"));
});

test("static: private derivation uses verified financial records and separates ledger from commerce", () => {
  for (const fragment of [
    "c.verified_at >= p_cutoff", "btrim(c.transaction_ref)", "public.is_order_payment_verified",
    "public.payment_transaction_registry", "sum(i.unit_sen::bigint * i.quantity) = o.subtotal_sen",
    "o.checkout_session_id = c.id", "public.order_disputes", "public.order_refunds", "public.order_items",
    "d.admin_fulfilment_verified", "o.handed_over_at", "o.protection_expires_at",
    "bool_and(coalesce(o.final_at <= p_as_of, false))", "sum(o.subtotal_sen - o.refunded_sen) FILTER",
    "ORDER BY c.qualified_at, c.source_id", "pg_try_advisory_xact_lock", "read committed",
    "c.refunded_at > history.qualified_at", "OR history.active", "FOR SHARE OF p, u NOWAIT",
    "next_award.requalifies_after_id = r.id", "EXCEPTION WHEN OTHERS",
  ]) assert.ok(standalone.includes(fragment), fragment);
  assert.doesNotMatch(standalone, /public\.(payout_allocations|withdrawal_requests)|\bauto_complete\b/);
});

test("static: disposable verifier includes runtime scenarios and never commits", () => {
  for (const message of [
    "Default-disabled", "Unverified member", "Existing verification failed", "multi-seller threshold",
    "Individual seller eligibility", "Open dispute", "RM5 partial refund", "RM4.99 partial refund",
    "pre-order food", "negative calculated balance", "duplicate reversal", "MYT rollover",
    "Cap re-ranking", "Worker error", "Failed subject did not recover", "Unexpected API-role access",
  ]) assert.ok(verifier.includes(message), message);
  assert.doesNotMatch(verifier, /^COMMIT;/m);
});

test("static: hosted rehearsal pins the reviewed body and uses fixture-free rollback", () => {
  const hostedBody = body(hostedVerifier);
  assert.equal(hostedBody, body(standalone));
  assert.equal(createHash("sha256").update(hostedBody).digest("hex"),
    "caaf7db687bed494739ba4ccd36784371a32035a9b3d3875e0231eef2c6ff77b");
  const wrapper = hostedVerifier.replace(hostedBody, "").replace(/^--.*$/gm, "");
  assert.match(wrapper, /^\s*BEGIN;/);
  assert.match(wrapper.trimEnd(), /ROLLBACK;$/);
  assert.match(wrapper, /SET LOCAL transaction_timeout = '30s';/);
  assert.doesNotMatch(wrapper, /^\s*(?:COMMIT|INSERT|UPDATE|DELETE|GRANT|CREATE|ALTER|DROP)\b/im);
  assert.match(hostedCleanup, /^BEGIN READ ONLY;$/m);
  assert.match(hostedCleanup.trimEnd(), /ROLLBACK;$/);
  assert.doesNotMatch(hostedCleanup, /^\s*(?:COMMIT|INSERT|UPDATE|DELETE|GRANT|CREATE|ALTER|DROP)\b/im);
});

// Independent model of the frozen rules. The rollback verifier exercises the actual SQL.
const qualifies = ({ amount, refunded = 0, funding = 0, fulfilled = true, final = true, full = false }) =>
  fulfilled && final && !full ? amount - refunded - funding : 0;
const buyerAward = (children) => children.length && children.every((child) => child.final !== false)
  && children.reduce((sum, child) => sum + qualifies(child), 0) >= minimum ? buyerPoints : 0;
const sellerAward = (child) => qualifies(child) >= minimum ? sellerPoints : 0;
const mytDate = (timestamp) => new Date(Date.parse(timestamp) + 8 * 60 * 60 * 1000).toISOString().slice(0, 10);

function rankAwards(rows, cap) {
  const days = new Map();
  return [...rows].sort((a, b) => Date.parse(a.at) - Date.parse(b.at) || a.id.localeCompare(b.id))
    .filter(({ at }) => {
      const date = mytDate(at);
      const index = (days.get(date) ?? 0) + 1;
      days.set(date, index);
      return index <= cap;
    }).map(({ id }) => id);
}

test("model: exact RM5, aggregate small children, independent sellers and all final", () => {
  assert.equal(verification, 20);
  assert.equal(buyerAward([{ amount: 500 }]), 20);
  assert.equal(buyerAward([{ amount: 499 }]), 0);
  assert.equal(buyerAward([{ amount: 300 }, { amount: 400 }]), 20);
  assert.equal(sellerAward({ amount: 300 }), 0);
  assert.equal(sellerAward({ amount: 500 }), 25);
  assert.equal(buyerAward([{ amount: 700 }, { amount: 300, final: false }]), 0);
});

test("model: verified fulfilment, full and partial refunds and buyer-funded amounts", () => {
  assert.equal(sellerAward({ amount: 700, fulfilled: false }), 0);
  assert.equal(sellerAward({ amount: 700, refunded: 200 }), 25);
  assert.equal(sellerAward({ amount: 700, refunded: 201 }), 0);
  assert.equal(sellerAward({ amount: 700, full: true }), 0);
  assert.equal(buyerAward([{ amount: 700, funding: 201 }]), 0);
  assert.equal(buyerAward([{ amount: 700, full: true }, { amount: 500 }]), 20);
});

test("model: MYT midnight, cap tie-breaking and promotion are deterministic", () => {
  const rows = Array.from({ length: 11 }, (_, i) => ({
    id: String(i).padStart(2, "0"), at: "2026-12-02T16:00:00Z",
  })).reverse();
  const previousDay = { id: "prev", at: "2026-12-02T15:59:59Z" };
  assert.equal(mytDate(previousDay.at), "2026-12-02");
  assert.equal(mytDate(rows[0].at), "2026-12-03");
  assert.deepEqual(rankAwards([previousDay, ...rows], buyerCap), ["prev", "00", "01", "02", "03", "04"]);
  assert.deepEqual(rankAwards(rows.filter(({ id }) => id !== "00"), buyerCap), ["01", "02", "03", "04", "05"]);
  assert.equal(rankAwards(rows, buyerCap).length * buyerPoints + rankAwards(rows, sellerCap).length * sellerPoints, 350);
});

test("model: replay and negative balance when an earned award was already spent", () => {
  const ledger = new Map();
  const append = (key, delta) => { if (!ledger.has(key)) ledger.set(key, delta); };
  append("source", buyerPoints);
  append("source", buyerPoints);
  append("spend", -buyerPoints);
  append("reverse:source", -buyerPoints);
  append("reverse:source", -buyerPoints);
  assert.equal([...ledger.values()].reduce((sum, value) => sum + value, 0), -20);
  append("requalify:reverse:source", buyerPoints);
  append("requalify:reverse:source", buyerPoints);
  assert.equal([...ledger.values()].reduce((sum, value) => sum + value, 0), 0);
});

test("model: overlapping requests retry durable facts without growing the cap", async () => {
  const active = new Set();
  const ledger = new Set();
  const inputs = Array.from({ length: 6 }, (_, i) => ({ id: String(i), at: "2026-12-02T16:00:00Z" }));
  const reconcile = async (subject, interrupt = false) => {
    if (active.has(subject)) return "busy";
    active.add(subject);
    try {
      await Promise.resolve();
      if (interrupt) throw new Error("Injected worker error");
      for (const id of rankAwards(inputs, buyerCap)) ledger.add(id);
      return "reconciled";
    } finally {
      active.delete(subject);
    }
  };
  const interrupted = reconcile("member", true);
  assert.equal(await reconcile("member"), "busy");
  await assert.rejects(interrupted, /Injected worker error/);
  assert.equal(ledger.size, 0);
  assert.equal(await reconcile("member"), "reconciled");
  assert.equal(await reconcile("member"), "reconciled");
  assert.equal(ledger.size, buyerCap);
});
