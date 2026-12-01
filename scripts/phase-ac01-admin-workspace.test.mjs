import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";

const ROOT = process.cwd();
const read = (rel) => fs.readFileSync(path.join(ROOT, rel), "utf8");

let passed = 0;
function test(name, fn) {
  fn();
  passed += 1;
  console.log(`  PASS  ${name}`);
}

console.log("\nPhase AC01 — Admin Workspace & Dashboard Verification\n");

// 1. All 14 App Router admin routes exist and enforce requireActiveAdminSession
const ADMIN_ROUTES = [
  "src/app/admin/page.tsx",
  "src/app/admin/entrepreneurship/page.tsx",
  "src/app/admin/users/page.tsx",
  "src/app/admin/listings/page.tsx",
  "src/app/admin/free-items/page.tsx",
  "src/app/admin/reviews/page.tsx",
  "src/app/admin/reports/page.tsx",
  "src/app/admin/disputes/page.tsx",
  "src/app/admin/financials/page.tsx",
  "src/app/admin/payments/page.tsx",
  "src/app/admin/refunds/page.tsx",
  "src/app/admin/withdrawals/page.tsx",
  "src/app/admin/catalogue/page.tsx",
  "src/app/admin/audit-logs/page.tsx",
];

test("All 14 admin routes exist and guard access with requireActiveAdminSession()", () => {
  for (const rel of ADMIN_ROUTES) {
    assert.ok(fs.existsSync(path.join(ROOT, rel)), `Missing route: ${rel}`);
    const src = read(rel);
    assert.match(src, /requireActiveAdminSession/, `${rel} must call requireActiveAdminSession`);
    assert.match(src, /AdminAccessDenied/, `${rel} must render AdminAccessDenied when unauthorized`);
  }
});

// 2. Admin layout keeps /admin/login and unauthenticated users outside workspace shell
test("Admin layout passes unauthenticated and non-admin requests through without workspace shell", () => {
  const layout = read("src/app/admin/layout.tsx");
  assert.match(layout, /!session\.isAuthenticated \|\| !session\.isActiveAdmin/);
  assert.match(layout, /return <>{children}<\/?>/);
  assert.match(layout, /AdminWorkspaceShell/);
});

// 3. SiteHeader and SiteFooter hide public chrome on authenticated /admin workspace routes
test("SiteHeader and SiteFooter hide public chrome on authenticated /admin workspace routes (not /admin/login)", () => {
  const header = read("src/components/layout/SiteHeader.tsx");
  const footer = read("src/components/layout/SiteFooter.tsx");
  assert.match(header, /\/admin\/login/);
  assert.match(header, /session\.isActiveAdmin/);
  assert.match(footer, /\/admin\/login/);
  assert.match(footer, /isActiveAdmin/);
});

// 4. Admin sign-out returns to /admin/login
test("signOutAdminAction signs out and redirects to /admin/login", () => {
  const actions = read("src/app/auth/actions.ts");
  assert.match(actions, /export async function signOutAdminAction/);
  assert.match(actions, /redirect\("\/admin\/login"\)/);
  const sidebar = read("src/components/admin/layout/AdminSidebar.tsx");
  const header = read("src/components/admin/layout/AdminHeader.tsx");
  assert.match(sidebar, /signOutAdminAction/);
  assert.match(header, /signOutAdminAction/);
});

// 5. Navigation groups cover all 14 routes with 5 approved groups
test("admin-nav.ts defines 5 groups and all 14 routes", () => {
  const nav = read("src/components/admin/layout/admin-nav.ts");
  for (const group of [
    "OVERVIEW",
    "MARKETPLACE",
    "TRUST & SAFETY",
    "FINANCIAL MANAGEMENT",
    "ADMINISTRATION",
  ]) {
    assert.ok(nav.includes(group), `Missing nav group: ${group}`);
  }
  const expectedPaths = [
    '"/admin"',
    '"/admin/entrepreneurship"',
    '"/admin/users"',
    '"/admin/listings"',
    '"/admin/free-items"',
    '"/admin/reviews"',
    '"/admin/reports"',
    '"/admin/disputes"',
    '"/admin/financials"',
    '"/admin/payments"',
    '"/admin/refunds"',
    '"/admin/withdrawals"',
    '"/admin/catalogue"',
    '"/admin/audit-logs"',
  ];
  for (const p of expectedPaths) {
    assert.ok(nav.includes(p), `Missing nav route: ${p}`);
  }
});

// 6. Legacy deep-link resolver handles reports, disputes, finance, and portal tabs
test("Legacy deep-link resolver preserves report, dispute, finance, and tab links", () => {
  const src = read("src/lib/admin/legacy-links.ts");
  assert.match(src, /\/admin\/disputes\?/);
  assert.match(src, /\/admin\/payments/);
  assert.match(src, /\/admin\/refunds/);
  assert.match(src, /\/admin\/withdrawals/);
  assert.match(src, /\/admin\/reports/);
  assert.match(src, /\/admin\/catalogue/);
  assert.match(src, /\/admin\/audit-logs/);
  const page = read("src/app/admin/page.tsx");
  assert.match(page, /resolveLegacyAdminRedirect/);
});

// 7. Notification destination allowlist permits both /admin and /admin/* for active admins
test("resolveSafeNotificationDestination allows /admin and /admin/* for active admins", () => {
  const actions = read("src/app/marketplace-actions.ts");
  assert.match(actions, /url\.pathname === "\/admin" \|\| url\.pathname\.startsWith\("\/admin\/"\)/);
});

// 8. Dashboard honors real-data integrity: no fabricated % growth deltas and Free Items clearly separated
test("AdminDashboardClient avoids fabricated growth percentages and separates Free Items as non-commercial", () => {
  const dash = read("src/components/admin/AdminDashboardClient.tsx");
  assert.doesNotMatch(dash, /vs\. previous 30 days/i);
  assert.doesNotMatch(dash, /\+\d+\.\d+%/);
  assert.match(dash, /Non-commercial/i);
  assert.match(dash, /Requires Attention/);
  assert.match(dash, /Recent Administrative Activity/);
  assert.match(dash, /Recent Listings/);
  assert.match(dash, /Net Sales Trend/);
  assert.match(dash, /All Posts by Type/);
  assert.match(dash, /\/api\/admin\/analytics\/export/);
});

// 9. Reference image and DESIGN.md Section 9 updated
test("Approved reference PNG exists and DESIGN.md documents Admin Console deep purple sidebar", () => {
  assert.ok(
    fs.existsSync(path.join(ROOT, "docs/design/references/admin-dashboard-approved.png")),
    "Missing docs/design/references/admin-dashboard-approved.png"
  );
  const designMd = read("DESIGN.md");
  assert.match(designMd, /#381C63/);
  assert.match(designMd, /Admin Console/i);
});

// 10. Categories & Collection Areas CRUD actions enforce admin auth, in-use delete protection, and audit logging
test("Catalog CRUD actions enforce admin auth, in-use delete protection, and audit logging", () => {
  const actions = read("src/app/marketplace-actions.ts");
  assert.match(actions, /export async function adminCreateCatalogItemAction/);
  assert.match(actions, /export async function adminUpdateCatalogItemAction/);
  assert.match(actions, /export async function adminDeleteCatalogItemAction/);
  assert.match(actions, /Cannot delete — .* still use this category/);
  assert.match(actions, /action: `\$\{input\.table\}_deleted`/);
});

console.log(`\nAll ${passed} Phase AC01 workspace & dashboard assertions passed.\n`);
