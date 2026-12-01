import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import sharp from "sharp";
import ts from "typescript";
import { memberAvatarSrc, memberInitials } from "../src/lib/member-avatar.ts";
import { sanitizePublicReviewRow } from "../src/lib/reviews/presentation.ts";
import { uniqueHomeListings } from "../src/lib/home.ts";

const read = (path) => readFileSync(new URL("../" + path, import.meta.url),"utf8").replaceAll("\r\n","\n");
const uid = "11111111-1111-4111-8111-111111111111";
const peer = "22222222-2222-4222-8222-222222222222";
const avatar = uid + "/33333333-3333-4333-8333-333333333333.webp";
function load(path, mocks) {
  const source = ts.transpileModule(read(path), { compilerOptions: { module: ts.ModuleKind.CommonJS } }).outputText;
  const exports = {};
  new Function("exports","require",source)(exports,(name) => mocks[name]);
  return exports;
}

test("personal avatars stay off signed-out and anonymous review projections", () => {
  const review = {
    id: "review", listing_id: "listing", buyer_id: uid, rating: 5,
    comment: "Fixture", created_at: "2026-11-28T04:00:00Z",
  };
  const profile = { display_name: "Photo Owner", avatar_url: avatar };
  assert.equal(sanitizePublicReviewRow({ review, profile }).reviewerAvatarUrl, null);
  assert.equal(sanitizePublicReviewRow({ review, profile, viewerUserId: peer }).reviewerAvatarUrl, memberAvatarSrc(uid,avatar));
  const anonymous = sanitizePublicReviewRow({ review: { ...review, is_anonymous:true }, profile, viewerUserId: peer });
  assert.equal(anonymous.reviewerAvatarUrl, null);
  assert.doesNotMatch(JSON.stringify(anonymous), /Photo Owner|11111111/);
  assert.equal(memberAvatarSrc(peer, avatar), null);
  assert.equal(memberAvatarSrc(uid, uid + "/../secret.webp"), null);
  assert.equal(memberInitials("  Aina UMS "), "AU");
});

test("avatar API rejects guests before profile or storage reads", async () => {
  let user = null;
  let storageReads = 0;
  const { GET } = load("src/app/api/member-avatar/[memberId]/route.ts", {
    "@/lib/buyer/validation": { isValidUuid: (value) => value === uid },
    "@/lib/member-avatar": await import("../src/lib/member-avatar.ts"),
    "@/lib/supabase/server": {
      createSupabaseServerClient: async () => ({
        auth: { getUser: async () => ({ data: { user } }) },
        from: () => ({ select() { return this; }, eq() { return this; }, maybeSingle: async () => ({ data: { avatar_url: avatar } }) }),
      }),
    },
    "@/lib/supabase/service": { getServerServiceClient: () => ({
      storage: { from: () => ({ download: async () => {
        storageReads++;
        return { data: new Blob(["fixture"]) };
      } }) },
    }) },
  });
  const request = new Request("https://buyu.invalid/api/member-avatar/" + uid);
  const params = Promise.resolve({ memberId: uid });
  assert.equal((await GET(request,{ params })).status,404);
  assert.equal(storageReads,0);
  user = { id: peer };
  const visible = await GET(request,{ params });
  assert.equal(visible.status,200);
  assert.equal(visible.headers.get("Cache-Control"),"private, no-store");
  assert.equal(storageReads,1);
});

async function loadActions(supabase, storage) {
  return load("src/app/account/personalisation-actions.ts", {
    "node:crypto": { randomUUID: () => "44444444-4444-4444-8444-444444444444" },
    "next/cache": { revalidatePath() {} },
    sharp: { default: sharp },
    "@/lib/auth/validation": { validatePassword: (password) => password.length >= 8 ? null : "Too short" },
    "@/lib/buyer/validation": { evaluateBuyerEligibility: () => ({ eligible: true, userId: uid }) },
    "@/lib/member-avatar": await import("../src/lib/member-avatar.ts"),
    "@/lib/supabase/server": { createSupabaseServerClient: async () => supabase, getSessionSummary: async () => ({}) },
    "@/lib/supabase/service": { getServerServiceClient: () => storage },
  });
}

test("password updates require successful current-password verification for the same user", async () => {
  const calls = [];
  let verified = peer;
  const { changeMemberPassword } = await loadActions({
    auth: {
      getUser: async () => ({ data: { user: { id: uid, email: "fixture@ums.edu.my" } } }),
      signInWithPassword: async (values) => { calls.push(values); return { data: { user: { id: verified } } }; },
      updateUser: async (values) => { calls.push(values); return { error: null }; },
    },
  });
  const form = new FormData();
  form.set("currentPassword","fixture-old");
  form.set("newPassword","fixture-new");
  form.set("confirmPassword","wrong confirmation");
  assert.equal((await changeMemberPassword(form)).ok,false);
  assert.equal(calls.length,0);
  form.set("confirmPassword","fixture-new");
  assert.equal((await changeMemberPassword(form)).ok,false);
  assert.equal(calls.length,1);
  verified = uid;
  assert.equal((await changeMemberPassword(form)).ok,true);
  assert.deepEqual(calls.at(-1),{ password: "fixture-new", current_password: "fixture-old" });
});

test("avatar rejects malformed images and persists the validated replacement before cleanup", async () => {
  let record = avatar;
  let loseUpdateResponse = false;
  const events = [];
  const { saveMemberAvatar } = await loadActions({
    from: () => {
      let update;
      return {
        select() { return this; }, eq() { return this; },
        update(values) { update = values.avatar_url; return this; },
        async maybeSingle() {
          if (update === undefined) return { data: { avatar_url: record } };
          events.push("profile");
          record = update;
          return loseUpdateResponse ? { error: { message: "Fixture lost response" } } : { data: { id: uid } };
        },
      };
    },
  }, {
    storage: { from: () => ({
      async upload(path, contents) {
        events.push("upload");
        assert.ok(path.startsWith(uid + "/"));
        const meta = await sharp(contents).metadata();
        assert.equal(meta.format,"webp");
        assert.equal(meta.width,320);
        return { error: null };
      },
      async remove(paths) { events.push(paths[0]); },
    }) },
  });
  const form = new FormData();
  form.set("photo",new File(["Invalid"],"bad.png",{ type: "image/png" }));
  assert.equal((await saveMemberAvatar(form)).ok,false);
  assert.deepEqual(events,[]);
  const png = await sharp({ create: { width: 64, height: 64, channels: 3, background: "purple" } }).png().toBuffer();
  form.set("photo",new File([png],"good.png",{ type: "image/png" }));
  assert.equal((await saveMemberAvatar(form)).ok,true);
  assert.deepEqual(events,["upload","profile",avatar]);
  assert.notEqual(record,avatar);
  record = avatar;
  events.length = 0;
  loseUpdateResponse = true;
  assert.equal((await saveMemberAvatar(form)).ok,true);
  assert.deepEqual(events,["upload","profile",avatar]);
  assert.notEqual(record,avatar);
});

test("home preserves the approved section order and keeps Free Items separate", () => {
  const component = read("src/components/home/HomeListingSection.tsx");
  assert.ok(component.indexOf("<DiscoveryBanners") < component.indexOf("Recommended for You"));
  assert.ok(component.indexOf("Recommended for You") < component.indexOf("More Campus Finds"));
  assert.deepEqual(uniqueHomeListings([
    { id: "a",listingType: "preloved" },{ id: "b",listingType: "free" },{ id: "a",listingType: "preloved" },
  ]).map((row) => row.id),["a"]);
});

test("SQL verifier embeds the migration and defines the intended deterministic rank", () => {
  const sql = read("docs/sql/phase-ic-account-personalisation.sql");
  const verify = read("docs/sql/phase-ic-account-personalisation.verify.sql");
  assert.equal(sql.match(/^BEGIN;\n([\s\S]*?)^COMMIT;$/m)[1],
    verify.match(/^-- BEGIN EMBEDDED MIGRATION BODY\n([\s\S]*?)^-- END EMBEDDED MIGRATION BODY$/m)[1]);
  assert.match(verify, /\nROLLBACK;\s*$/);
  assert.match(sql, /i\.category_id, 4 AS weight/);
  assert.match(sql, /SELECT DISTINCT e\.category_id, 3/);
  assert.match(sql, /SELECT DISTINCT e\.category_id, 2/);
  assert.match(sql, /interval '30 days'/);
  assert.match(sql, /relevance,0\) DESC,e\.recency DESC NULLS LAST,e\.id ASC\s+LIMIT 12/);
  assert.match(sql, /internal_is_blocked_between\(viewer.id,l.seller_id\)/);
});
