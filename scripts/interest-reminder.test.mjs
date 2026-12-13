import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import React from "react";
import ts from "typescript";

const read = (path) =>
  readFileSync(new URL("../" + path, import.meta.url), "utf8").replaceAll("\r\n", "\n");

function loadTsx(path, mocks = {}) {
  const source = ts.transpileModule(read(path), {
    compilerOptions: {
      module: ts.ModuleKind.CommonJS,
      target: ts.ScriptTarget.ES2022,
      jsx: ts.JsxEmit.React,
    },
  }).outputText;
  const mod = { exports: {} };
  new Function("exports", "module", "require", "React", source)(
    mod.exports,
    mod,
    (specifier) => {
      if (specifier === "react") return React;
      if (specifier in mocks) return mocks[specifier];
      throw new Error(`Unmocked import: ${specifier}`);
    },
    React
  );
  return mod.exports;
}

const buyerValidation = loadTsx("src/lib/buyer/validation.ts", {
  "@/types/marketplace": {},
});

const modalModule = loadTsx("src/components/home/InterestReminderModal.tsx", {
  "next/navigation": { useRouter: () => ({ push() {} }) },
  "lucide-react": { Sparkles: () => null, X: () => null },
});

function makeStorage() {
  const map = new Map();
  return {
    getItem: (k) => (map.has(k) ? map.get(k) : null),
    setItem: (k, v) => map.set(k, String(v)),
    _map: map,
  };
}

function makeSession(overrides = {}) {
  const profile = {
    id: "11111111-1111-4111-8111-111111111111",
    email: "student@iluv.ums.edu.my",
    university_role: "student",
    status: "active",
    restriction_reason: null,
    full_name: "Test Student",
    display_name: "Test Student",
    faculty: "FCI",
    bio: null,
    avatar_url: null,
    created_at: "2026-12-13T00:00:00Z",
  };
  return {
    isAuthenticated: true,
    isEmailVerified: true,
    isActiveMember: true,
    isActiveAdmin: false,
    email: profile.email,
    profile,
    source: "supabase",
    ...overrides,
  };
}

function findElementByType(node, targetType) {
  if (!node || typeof node !== "object") return null;
  if (Array.isArray(node)) {
    for (const child of node) {
      const found = findElementByType(child, targetType);
      if (found) return found;
    }
    return null;
  }
  if (node.type === targetType) return node;
  if (node.props && node.props.children) {
    return findElementByType(node.props.children, targetType);
  }
  return null;
}

test("localStorage dismissal: versioned per-account isolation, persistence, no PII, and unavailable-storage safety", () => {
  const store = makeStorage();
  const userA = "11111111-1111-4111-8111-111111111111";
  const userB = "22222222-2222-4222-8222-222222222222";

  assert.equal(modalModule.getInterestReminderStorageKey(userA), `buyu:interest-reminder:v1:${userA}`);
  assert.equal(modalModule.isInterestReminderDismissed(userA, store), false);
  assert.equal(modalModule.isInterestReminderDismissed(userB, store), false);

  // Dismissing User A persists for User A, does NOT affect User B sharing the same browser
  assert.equal(modalModule.markInterestReminderDismissed(userA, store), true);
  assert.equal(modalModule.isInterestReminderDismissed(userA, store), true);
  assert.equal(modalModule.isInterestReminderDismissed(userB, store), false);

  // Stored value contains no email, name, or sensitive profile data
  const storedRaw = JSON.stringify(Array.from(store._map.entries()));
  assert.doesNotMatch(storedRaw, /@|iluv|ums|token|password/i);

  // Unavailable or throwing localStorage degrades gracefully without crashing
  const brokenStorage = {
    getItem() { throw new Error("SecurityError"); },
    setItem() { throw new Error("QuotaExceededError"); },
  };
  assert.equal(modalModule.isInterestReminderDismissed(userA, brokenStorage), false);
  assert.equal(modalModule.markInterestReminderDismissed(userA, brokenStorage), false);
  assert.equal(modalModule.isInterestReminderDismissed(userA, null), false);
  assert.equal(modalModule.markInterestReminderDismissed(userA, null), false);
});

test("HomePage server eligibility: shows reminder only to eligible student/staff with zero interests; excludes saved, guest, admin, restricted, demo, and query errors", async () => {
  const ReminderStub = () => null;
  const LandingStub = () => null;
  let currentSession = makeSession();
  let interestQueryResult = { data: [], error: null };
  let interestQueryCount = 0;

  const pageMod = loadTsx("src/app/page.tsx", {
    "next/link": { default: () => null },
    "lucide-react": { Info: () => null },
    "@/components/home/CategoryGrid": { CategoryGrid: () => null },
    "@/components/home/HomeListingSection": { HomeListingSection: () => null },
    "@/components/home/InterestReminderModal": { InterestReminderModal: ReminderStub },
    "@/components/home/SearchHero": { SearchHero: () => null },
    "@/components/home/SellerCta": { SellerCta: () => null },
    "@/components/landing/LandingPage": { LandingPage: LandingStub },
    "@/components/loading/marketplace": { HomeContentLoading: () => null },
    "@/lib/catalog": {
      getCategories: async () => ({ data: [], source: "supabase" }),
      getListings: async () => ({ data: [], source: "supabase" }),
    },
    "@/lib/buyer/validation": buyerValidation,
    "@/lib/home": { uniqueHomeListings: (items) => items },
    "@/lib/seller/validation": { evaluateSellerEligibility: () => ({ eligible: false }) },
    "@/lib/supabase/server": {
      getSessionSummary: async () => currentSession,
      createSupabaseServerClient: async () => ({
        from(table) {
          if (table === "favourites") {
            return {
              select: () => ({ eq: async () => ({ data: [], error: null }) }),
            };
          }
          if (table === "user_category_interests") {
            interestQueryCount++;
            return {
              select: () => ({
                eq: () => ({
                  limit: async () => interestQueryResult,
                }),
              }),
            };
          }
          throw new Error(`Unexpected table: ${table}`);
        },
        rpc: async () => ({ data: [], error: null }),
      }),
    },
  });

  async function renderHome(session, { demo, interestsRes } = {}) {
    currentSession = session;
    interestQueryResult = interestsRes ?? { data: [], error: null };
    interestQueryCount = 0;
    const tree = await pageMod.default({ searchParams: Promise.resolve(demo ? { demo: "1" } : {}) });
    if (tree.type === LandingStub) return { landing: true, reminder: null, interestQueryCount };
    // Resolve the inner async HomeContent element inside <Suspense>
    const findAsyncContent = (node) => {
      if (!node || typeof node !== "object") return null;
      if (Array.isArray(node)) {
        for (const c of node) {
          const r = findAsyncContent(c);
          if (r) return r;
        }
        return null;
      }
      if (typeof node.type === "function" && node.type.name === "HomeContent") return node;
      return node.props?.children ? findAsyncContent(node.props.children) : null;
    };
    const contentEl = findAsyncContent(tree);
    assert.ok(contentEl, "Expected HomeContent element");
    const contentTree = await contentEl.type(contentEl.props);
    return {
      landing: false,
      reminder: findElementByType(contentTree, ReminderStub),
      interestQueryCount,
    };
  }

  // 1. Eligible student with 0 saved interests -> shows reminder
  const studentRes = await renderHome(makeSession());
  assert.ok(studentRes.reminder);
  assert.equal(studentRes.reminder.props.userId, "11111111-1111-4111-8111-111111111111");
  assert.equal(studentRes.interestQueryCount, 1);

  // 2. Eligible staff with 0 saved interests -> shows reminder
  const staffSession = makeSession({
    email: "staff@ums.edu.my",
    profile: { ...makeSession().profile, id: "22222222-2222-4222-8222-222222222222", email: "staff@ums.edu.my", university_role: "staff" },
  });
  const staffRes = await renderHome(staffSession);
  assert.ok(staffRes.reminder);
  assert.equal(staffRes.reminder.props.userId, "22222222-2222-4222-8222-222222222222");

  // 3. User with saved interests -> does NOT show reminder
  const savedRes = await renderHome(makeSession(), { interestsRes: { data: [{ category_id: "textbooks" }], error: null } });
  assert.equal(savedRes.reminder, null);

  // 4. Guest -> renders LandingPage, no reminder
  const guestRes = await renderHome(makeSession({ isAuthenticated: false, isEmailVerified: false, isActiveMember: false, profile: null }));
  assert.equal(guestRes.landing, true);
  assert.equal(guestRes.reminder, null);

  // 5. Dual-role admin -> does NOT show reminder and skips interest query
  const adminRes = await renderHome(makeSession({ isActiveAdmin: true }));
  assert.equal(adminRes.reminder, null);
  assert.equal(adminRes.interestQueryCount, 0);

  // 6. Restricted user -> does NOT show reminder
  const restrictedRes = await renderHome(
    makeSession({ isActiveMember: false, profile: { ...makeSession().profile, status: "suspended" } })
  );
  assert.equal(restrictedRes.reminder, null);

  // 7. Demo mode -> does NOT show reminder
  const demoRes = await renderHome(makeSession(), { demo: true });
  assert.equal(demoRes.reminder, null);

  // 8. Interest query failure -> homepage still renders cleanly, reminder fails closed
  const errorRes = await renderHome(makeSession(), { interestsRes: { data: null, error: { message: "transient DB error" } } });
  assert.equal(errorRes.reminder, null);
});

test("REC-LITE modal design, /account#interests target, Escape/focus handling, and zero recommendation/DB changes", () => {
  const modalSrc = read("src/components/home/InterestReminderModal.tsx");
  const accountSrc = read("src/components/account/MyAccountWorkspace.tsx");
  const homeSectionSrc = read("src/components/home/HomeListingSection.tsx");

  // Exact destination matches existing My Account -> My Interests hash handler
  assert.equal(modalModule.INTEREST_REMINDER_DESTINATION, "/account#interests");
  assert.match(accountSrc, /\{\s*id:\s*"interests",\s*label:\s*"My Interests"/);
  assert.match(accountSrc, /window\.location\.hash\.slice\(1\)/);

  // Approved copy & compact layout
  assert.match(modalSrc, /Make Buy-U yours\./);
  assert.match(modalSrc, /Tell us what you&apos;re interested in to discover products and services/);
  assert.match(modalSrc, /Set my interests/);
  assert.match(modalSrc, /Maybe later/);
  assert.match(modalSrc, /You can update your interests anytime in My Account\./);
  assert.match(modalSrc, /max-w-\[400px\]/);
  assert.match(modalSrc, /Sparkles/);
  assert.match(modalSrc, /event\.key === "Escape"/);
  assert.match(modalSrc, /dismissedInVisitRef/);
  assert.doesNotMatch(modalSrc, /checkbox|complete_interest_onboarding|save_member_category_interests/i);

  // Existing recommendation heading preserved untouched
  assert.match(homeSectionSrc, /Recommended for You/);
  assert.doesNotMatch(homeSectionSrc, /Discover on Campus/);
});
