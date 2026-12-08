import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import test from "node:test";
import {
  executeNotifyFreeNoticeEmpty,
  freeNoticeEmptyDedupeKey,
  freeNoticePhotoHref,
  getNoticeboardStatus,
  matchesNoticeboardSearch,
  parseFreeNoticeEmptyDedupeKey,
  takeFreeEmptyRateLimitSlot,
  validateNoticeboardPost,
} from "../src/lib/marketplace/free-noticeboard.ts";

import { evaluateBuyerEligibility } from "../src/lib/buyer/validation.ts";

const read = (file) => readFileSync(new URL(`../${file}`, import.meta.url), "utf8").replaceAll("\r\n", "\n");

test("Free Items input requires a title, actual typed location and 1–5 separate photos, with optional description", () => {
  const input = { title: "Free textbooks", description: "", pickupLocation: "Blok Alpha common room", imagePaths: ["owner/photo.jpg"] };
  assert.equal(validateNoticeboardPost(input), null);
  assert.match(validateNoticeboardPost({ ...input, title: "   " }), /Item name/);
  assert.match(validateNoticeboardPost({ ...input, pickupLocation: "  " }), /pickup location/);
  assert.match(validateNoticeboardPost({ ...input, imagePaths: [] }), /1 to 5/);
  assert.match(validateNoticeboardPost({ ...input, imagePaths: ["x", "x"] }), /duplicate/);
});

test("Free Items search matches each field case-insensitively", () => {
  const post = { title: "Textbooks", description: "With Stationery", pickupLocation: "Blok ALPHA" };
  for (const term of ["TEXT", " stationery ", "alpha"]) assert.equal(matchesNoticeboardSearch(post, term), true);
  assert.equal(matchesNoticeboardSearch(post, "hostel"), false);
});

test("Expiry starts at the exact cutoff while hidden and removed remain separate", () => {
  const expiresAt = "2026-11-29T04:00:00Z";
  const now = Date.parse(expiresAt);
  assert.equal(getNoticeboardStatus({ expiresAt, status: "active" }, now - 1), "Active");
  assert.equal(getNoticeboardStatus({ expiresAt, status: "active" }, now), "Expired");
  assert.equal(getNoticeboardStatus({ expiresAt, status: "hidden" }, now), "Moderated");
  assert.equal(getNoticeboardStatus({ expiresAt, status: "closed" }, now), "Removed");
});

test("Guest discovery and photo access fail closed before querying notices", () => {
  const data = read("src/lib/marketplace/free-noticeboard-data.ts");
  const proxy = read("src/app/api/free-items/photo/route.ts");
  const catalogue = read("src/lib/catalog.ts");
  assert.ok(data.indexOf("if (!buyer.eligible || !buyer.userId)") < data.indexOf('.from("free_notices")'));
  assert.ok(proxy.indexOf("evaluateBuyerEligibility(session).eligible") < proxy.indexOf('.from("free_notices")'));
  assert.match(proxy, /Cache-Control.*private, no-store/);
  assert.match(catalogue, /\.eq\("status", "active"\)\.gt\("expires_at"/);
  assert.equal(freeNoticePhotoHref("post-id", 2), "/api/free-items/photo?post=post-id&index=2");
});

test("Chat resolves the active donor, checks blocking, reuses the pair and skips automated messages", () => {
  const actions = read("src/app/messages/actions.ts");
  const open = actions.slice(actions.indexOf("export async function startConversationAction"), actions.indexOf("export async function sendMessageAction"));
  const migration = read("docs/sql/phase-10m-contextual-messaging.sql");
  assert.match(actions, /if \(freeNoticeId\)[\s\S]*?eq\("status", "active"\)[\s\S]*?peerId = notice\.contributor_id/);
  assert.match(actions, /checkBlockedBidirectional\(supabase, userId, peerId\)/);
  assert.match(open, /rpc\("open_contextual_conversation"/);
  assert.match(migration, /pg_advisory_xact_lock\(hashtextextended\('chat-pair:'/);
  assert.match(migration, /EXCEPTION WHEN unique_violation/);
  assert.doesNotMatch(open, /sendMessageAction|from\("messages"\)|create_free_notice_claim_atomic|create_cart_checkout_atomic/);
});

test("Free Items embeds the exact migration and retains the rollback and access controls", () => {
  const migration = read("docs/sql/phase-10g-free-items-noticeboard.sql");
  const verify = read("docs/sql/phase-10g-free-items-noticeboard.verify.sql");
  const body = migration.match(/^BEGIN;\n\n([\s\S]+)\n\nCOMMIT;\n?$/)?.[1];
  const embedded = verify.match(/-- BEGIN EXACT STANDALONE MIGRATION BODY\n([\s\S]+)\n-- END EXACT STANDALONE MIGRATION BODY/)?.[1];
  assert.ok(body && embedded);
  assert.equal(createHash("sha256").update(body).digest("hex"), createHash("sha256").update(embedded).digest("hex"));
  assert.equal(body, embedded);
  assert.equal((verify.match(/^BEGIN;$/gm) ?? []).length, 1);
  assert.match(verify, /^ROLLBACK;$/m);
  assert.doesNotMatch(verify, /^COMMIT;/m);
  assert.doesNotMatch(migration, /\b(?:CREATE|DROP) TABLE\b|\bDROP COLUMN\b/i);
  assert.match(body, /FOR UPDATE/);
  assert.match(body, /p_acknowledged IS DISTINCT FROM true/);
  assert.match(body, /v_post\.expires_at > v_now/);
  assert.match(body, /REVOKE EXECUTE ON FUNCTION public\.create_free_notice_claim_atomic/);
  assert.match(body, /UPDATE storage\.buckets SET public = false WHERE id = 'free-items'/);
});

const DONOR_ID = "11111111-1111-4111-8111-111111111111";
const REPORTER_ID = "22222222-2222-4222-8222-222222222222";
const POST_ID = "33333333-3333-4333-8333-333333333333";

function createNotifyFixture(overrides = {}) {
  const nowMs = Date.parse("2026-12-05T12:00:00Z");
  const notice = {
    id: POST_ID,
    contributor_id: DONOR_ID,
    title: "Mixed Stationery Box",
    status: "active",
    expires_at: new Date(nowMs + 48 * 3_600_000).toISOString(),
    pickup_location: "Blok Alpha Common Room Table",
    ...overrides.notice,
  };
  const notifications = [];
  const seenKeys = new Set();
  const usageLog = new Map();
  const session = {
    isAuthenticated: true,
    isEmailVerified: true,
    isActiveMember: true,
    profile: {
      id: REPORTER_ID,
      status: "active",
      university_role: "student",
      restriction_reason: null,
      display_name: "Alya Rahman",
      full_name: "Alya binti Rahman",
      ...(overrides.profile ?? {}),
    },
    ...(overrides.session ?? {}),
  };

  const deps = {
    now: () => nowMs,
    getSession: async () => session,
    evaluateEligibility: evaluateBuyerEligibility,
    checkRateLimit: (userId, ts) => takeFreeEmptyRateLimitSlot(usageLog, userId, ts),
    fetchNotice: async (id) => (id === notice.id ? notice : null),
    insertNotification: async (row) => {
      const unique = `${row.user_id}:${row.dedupe_key}`;
      if (seenKeys.has(unique)) {
        return { code: "23505", message: "duplicate key value violates unique constraint" };
      }
      seenKeys.add(unique);
      notifications.push(row);
      return null;
    },
  };
  return { notice, notifications, deps, nowMs };
}

test("FI-N01 & FI-N04 & FI-N05 & FI-N12 & FI-N13: Eligible user notifies donor without altering post or creating orders/rewards", async () => {
  const { notice, notifications, deps } = createNotifyFixture();
  const initialStatus = notice.status;
  const initialExpiry = notice.expires_at;

  const res = await executeNotifyFreeNoticeEmpty({ id: POST_ID, acknowledged: true }, deps);
  assert.equal(res.ok, true);
  assert.equal(res.alreadyNotified, true);
  assert.equal(res.message, "Donor notified successfully.");
  assert.equal(notifications.length, 1);
  assert.equal(notifications[0].user_id, DONOR_ID);
  assert.equal(notifications[0].kind, "free_notice_empty");
  assert.equal(notifications[0].title, "All items reported collected");
  assert.equal(
    notifications[0].body,
    "Alya Rahman reported that no items remain from your Free Items post, 'Mixed Stationery Box'. Please check and update its availability.",
  );
  assert.equal(notifications[0].href, `/free-items?post=${POST_ID}`);
  assert.equal(notifications[0].dedupe_key, freeNoticeEmptyDedupeKey(POST_ID, REPORTER_ID));
  assert.equal(parseFreeNoticeEmptyDedupeKey(notifications[0].dedupe_key, REPORTER_ID), POST_ID);
  assert.equal(notice.status, initialStatus);
  assert.equal(notice.expires_at, initialExpiry);

  const actionsSrc = read("src/app/free-items/actions.ts");
  assert.doesNotMatch(actionsSrc, /from\("orders"\)|from\("payments"\)|from\("rewards_|from\("free_notice_claims"\)|update\(\{.*status/);
});

test("FI-N02 & FI-N03: Confirmation checkbox is required and cancel path creates no notification", async () => {
  const { notifications, deps } = createNotifyFixture();
  const res = await executeNotifyFreeNoticeEmpty({ id: POST_ID, acknowledged: false }, deps);
  assert.equal(res.ok, false);
  assert.match(res.message, /Confirm that no items remain/);
  assert.equal(notifications.length, 0);

  const clientSrc = read("src/components/free-items/FreeItemsClient.tsx");
  assert.match(clientSrc, /I confirm that no items remain\./);
  assert.match(clientSrc, /confirm\.action === "notify_empty"[\s\S]*?!acknowledged/);
  assert.match(clientSrc, /confirmation\.current\?\.close\(\)/);
});

test("FI-N06 & FI-N07: Repeat and concurrent duplicate submissions create at most one notification", async () => {
  const { notifications, deps } = createNotifyFixture();
  const [first, second, third] = await Promise.all([
    executeNotifyFreeNoticeEmpty({ id: POST_ID, acknowledged: true }, deps),
    executeNotifyFreeNoticeEmpty({ id: POST_ID, acknowledged: true }, deps),
    executeNotifyFreeNoticeEmpty({ id: POST_ID, acknowledged: true }, deps),
  ]);
  const successes = [first, second, third].filter((r) => r.ok);
  const dupes = [first, second, third].filter((r) => !r.ok && r.alreadyNotified);
  assert.equal(successes.length, 1);
  assert.equal(dupes.length, 2);
  assert.equal(notifications.length, 1);

  const dataSrc = read("src/lib/marketplace/free-noticeboard-data.ts");
  assert.match(dataSrc, /notifiedPostIds/);
  assert.match(dataSrc, /freeNoticeEmptyDedupeKey/);
});

test("FI-N08: Donor cannot notify their own post", async () => {
  const { notifications, deps } = createNotifyFixture({ profile: { id: DONOR_ID } });
  const res = await executeNotifyFreeNoticeEmpty({ id: POST_ID, acknowledged: true }, deps);
  assert.equal(res.ok, false);
  assert.match(res.message, /own Free Items post/);
  assert.equal(notifications.length, 0);
});

test("FI-N09: Unauthenticated, unverified, or restricted users are rejected server-side", async () => {
  for (const override of [
    { session: { isAuthenticated: false, profile: null } },
    { session: { isEmailVerified: false } },
    { session: { isActiveMember: false }, profile: { status: "restricted" } },
  ]) {
    const { notifications, deps } = createNotifyFixture(override);
    const res = await executeNotifyFreeNoticeEmpty({ id: POST_ID, acknowledged: true }, deps);
    assert.equal(res.ok, false);
    assert.equal(notifications.length, 0);
  }
});

test("FI-N10: Expired, removed, moderated, or missing-location posts reject reports", async () => {
  const past = new Date(Date.parse("2026-12-05T11:59:00Z")).toISOString();
  for (const noticeOverride of [
    { expires_at: past },
    { status: "closed" },
    { status: "hidden" },
    { pickup_location: null },
  ]) {
    const { notifications, deps } = createNotifyFixture({ notice: noticeOverride });
    const res = await executeNotifyFreeNoticeEmpty({ id: POST_ID, acknowledged: true }, deps);
    assert.equal(res.ok, false);
    assert.equal(notifications.length, 0);
  }
});

test("FI-N11: Donor retains manual Mark as Unavailable (remove) flow and UI hides Notify donor for own/inactive posts", () => {
  const clientSrc = read("src/components/free-items/FreeItemsClient.tsx");
  assert.match(clientSrc, /viewedPost\.contributorId !== userId &&[\s\S]*?getNoticeboardStatus\(viewedPost, now\) === "Active"/);
  assert.match(clientSrc, /No items remaining\?/);
  assert.match(clientSrc, /Let the donor know if all items have been collected\./);
  assert.match(clientSrc, /Are all items gone\?/);
  assert.match(clientSrc, /Your display name will be shared with the donor\. This will\s+not automatically remove the post\./);
});
