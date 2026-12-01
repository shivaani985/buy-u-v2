import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import * as jsxRuntime from "react/jsx-runtime";
import ts from "typescript";

const read = (file) => readFileSync(new URL("../" + file, import.meta.url), "utf8").replaceAll("\r\n", "\n");
function load(file, mocks, browser) {
  const code = ts.transpileModule(read(file), {
    compilerOptions: { module: ts.ModuleKind.CommonJS, jsx: ts.JsxEmit.ReactJSX },
  }).outputText;
  const exports = {};
  new Function("exports", "require", "window", code)(exports, (name) => (
    name === "react/jsx-runtime" ? jsxRuntime : mocks[name]
  ), browser);
  return exports;
}

const validUuid = (value) => /^[\da-f]{8}-(?:[\da-f]{4}-){3}[\da-f]{12}$/i.test(value);
const helpers = load("src/lib/notifications.ts", {
  "@/lib/disputes/validation": { isValidUuid: validUuid },
});

test("notification cursor preserves precision, rejects malformed filters, and renders in MYT", () => {
  const id = "12345678-abcd-4321-b123-123456789abc";
  const time = "2026-11-27T16:00:00.123456+00:00";
  assert.deepEqual(helpers.parseNotificationCursor(time + "|" + id), { time, id });
  assert.equal(helpers.parseNotificationCursor(time + ",or(id.gt.x)|" + id), null);
  assert.equal(helpers.parseNotificationCursor([time + "|" + id]), null);
  assert.match(helpers.formatNotificationTime(time), /28 Nov 2026.*MYT/);
  assert.equal(helpers.safeNotificationHref("/\\example.com"), null);
  assert.equal(helpers.safeNotificationHref("/orders/" + id), "/orders/" + id);
});

test("older unread notices remain accessible and tied timestamps page without duplicates", async () => {
  const rows = Array.from({ length: 105 }, (_, n) => ({
    id: "12345678-abcd-4321-b123-" + n.toString().padStart(12, "0"),
    created_at: n >= 40 ? "2026-11-28T08:00:00.123456+00:00" : "2026-11-27T18:00:00+00:00",
    read_at: n > 14 ? "2026-11-28T08:01:00+00:00" : null,
    kind: "new_message", title: "Fixture " + n, body: "Fixture", href: null,
  })).reverse();

  function from() {
    let selected = rows.slice();
    let count = false;
    return {
      select(_columns, options) { count = options?.head ?? false; return this; },
      eq(column, value) { assert.equal(column, "user_id"); assert.equal(value, "viewer"); return this; },
      order(column, options) { assert.ok(["created_at", "id"].includes(column) && !options.ascending); return this; },
      limit(size) { selected = selected.slice(0, size); this.max = size; return this; },
      is(column) { assert.equal(column, "read_at"); selected = rows.filter((r) => !r.read_at).slice(0, this.max); return this; },
      or(filter) {
        const match = /^created_at.lt.(.*),and\(created_at.eq.(.*),id.lt.(.*)\)$/.exec(filter);
        assert.ok(match);
        const [, time, tiedTime, id] = match;
        assert.equal(time, tiedTime);
        selected = rows.filter((r) => r.created_at < time || (r.created_at === time && r.id < id)).slice(0, this.max);
        return this;
      },
      then(resolve) { resolve({ data: selected, count: count ? selected.length : null }); },
    };
  }

  const { default: page } = load("src/app/notifications/page.tsx", {
    "next/link": { default: "link" },
    "@/components/notifications/NotificationsClient": { NotificationsClient: "inbox-fixture" },
    "@/lib/notifications": helpers,
    "@/lib/supabase/server": {
      getSessionSummary: async () => ({ isAuthenticated: true, profile: { id: "viewer" } }),
      createSupabaseServerClient: async () => ({ from }),
    },
  });
  const inbox = async (params) => (await page({ searchParams: Promise.resolve(params) }))
    .props.children.find((node) => node.type === "inbox-fixture").props;
  const first = await inbox({});
  assert.equal(first.items.length, 30);
  assert.equal(first.items.filter((row) => !row.readAt).length, 0);
  assert.equal(first.unreadCount, 15);
  const second = await inbox({ after: first.nextCursor });
  assert.equal(second.items.length, 30);
  assert.equal(new Set([...first.items, ...second.items].map((row) => row.id)).size, 60);
  const unread = await inbox({ filter: "unread" });
  assert.equal(unread.items.length, 15);
  assert.ok(unread.items.every((row) => !row.readAt));
});

test("account update rejects a zero-row write and does not save preferences", async () => {
  let update;
  let result = { data: null, error: null };
  const calls = [];
  const { updateAccountProfileAction } = load("src/app/marketplace-actions.ts", {
    "next/cache": { revalidatePath: (path) => calls.push(path) },
    "@/lib/supabase/server": {
      getSessionSummary: async () => ({ isAuthenticated: true, profile: { id: "owner" } }),
      createSupabaseServerClient: async () => ({
        from(table) {
          assert.equal(table, "profiles");
          return {
            update(value) { update = value; return this; },
            eq(column, id) { assert.equal(column, "id"); assert.equal(id, "owner"); return this; },
            select(columns) { assert.equal(columns, "id"); return this; },
            async maybeSingle() { return result; },
          };
        },
      }),
    },
  });
  const fields = { displayName: "  Test  ", bio: " About ", faculty: "", phone: "" };
  assert.equal((await updateAccountProfileAction(fields)).ok, false);
  assert.deepEqual(calls, []);
  result = { data: { id: "owner" }, error: null };
  assert.equal((await updateAccountProfileAction(fields)).ok, true);
  assert.deepEqual(Object.keys(update).sort(), ["bio", "display_name", "faculty", "phone", "updated_at"]);
  assert.deepEqual(calls, ["/account"]);
});

test("header badges resync after Realtime, cross-tab reads and reconnect", async () => {
  const browser = new EventTarget();
  browser.location = { pathname: "/notifications" };
  const snapshots = [];
  const cleanups = [];
  const counts = { unread: 15, messages: 3 };
  const actor = { isAuthenticated: true, isEmailVerified: true, profile: { id: "viewer", university_role: "student", status: "active" } };
  let pushChange;
  let subscribe;
  let refreshes = 0;
  const query = {
    select() { return this; },
    eq(column, value) { assert.equal(column, "user_id"); assert.equal(value, "viewer"); return this; },
    is() { return this; },
    in() { return Promise.resolve({ count: counts.messages }); },
    then(resolve) { resolve({ count: counts.unread }); },
  };
  const supabase = {
    auth: { getSession: async () => ({ data: { session: { user: { id: "viewer" }, access_token: "test" } } }) },
    realtime: { setAuth() {} },
    from() { return query; },
    channel() {
      return {
        on(_kind, options, handler) {
          assert.equal(options.filter, "user_id=eq.viewer");
          pushChange = handler;
          return this;
        },
        subscribe(handler) { subscribe = handler; return this; },
      };
    },
    async removeChannel() {},
  };
  const icons = new Proxy({}, { get: () => "icon" });
  const mocks = {
    react: {
      useEffect: (effect) => cleanups.push(effect()),
      useRef: (current) => ({ current }),
      useState: (value) => [value, (next) => {
        if (next && typeof next === "object" && next.userId === "viewer") snapshots.push(next.count);
      }],
    },
    "next/image": { default: "image" },
    "next/link": { default: "link" },
    "next/navigation": { usePathname: () => "/seller", useRouter: () => ({ refresh: () => refreshes++ }) },
    "lucide-react": icons,
    "@/app/auth/actions": {},
    "@/components/shared/MemberAvatar": { MemberAvatar: "avatar" },
    "@/lib/member-avatar": { memberAvatarSrc: () => null },
    "@/lib/supabase/client": { getSupabaseBrowserClient: () => supabase },
    "@/lib/notifications": helpers,
  };
  const props = { session: actor, cartCount: 0, unreadNotificationCount: 15, unreadMessageCount: 3, onOpenMobileMenu() {} };
  load("src/components/layout/SiteHeader.tsx", mocks, browser).SiteHeader(props);
  load("src/components/seller/dashboard/SellerDashboardHeader.tsx", mocks, browser).SellerDashboardHeader(props);
  const flush = () => new Promise((resolve) => setTimeout(resolve, 100));
  await flush();
  assert.deepEqual(snapshots.slice(-2), [15, 15]);
  counts.unread = 16;
  pushChange();
  await flush();
  assert.deepEqual(snapshots.slice(-2), [16, 16]);
  counts.unread = 0;
  browser.dispatchEvent(Object.assign(new Event("storage"), { key: helpers.NOTIFICATIONS_READ_EVENT }));
  await flush();
  assert.deepEqual(snapshots.slice(-2), [0, 0]);
  counts.unread = 1;
  subscribe("SUBSCRIBED");
  await flush();
  assert.deepEqual(snapshots.slice(-2), [1, 1]);
  assert.equal(refreshes, 4);
  for (const cleanup of cleanups.reverse()) cleanup?.();
});

test("toast dismissal leaves notices unread and failed View can be retried", async () => {
  const state = [];
  const effects = [];
  const pendingEffects = [];
  const requests = [];
  const navigation = [];
  let index = 0;
  let receive;
  let nextResult = { ok: false, message: "Read failed" };
  const mocks = {
    react: {
      useState(initial) {
        const key = index++;
        if (!(key in state)) state[key] = initial;
        return [state[key], (value) => { state[key] = value; }];
      },
      useRef(initial) {
        const key = index++;
        return state[key] ??= { current: initial };
      },
      useEffect(run, deps) {
        const key = index++;
        if (effects[key]?.deps.every((value, position) => value === deps[position])) return;
        pendingEffects.push(() => {
          effects[key]?.cleanup?.();
          effects[key] = { deps, cleanup: run() };
        });
      },
    },
    "next/navigation": { useRouter: () => ({ push: (href) => navigation.push(href) }) },
    "lucide-react": new Proxy({}, { get: () => "icon" }),
    "@/lib/notifications-client": {
      async readNotifications(...args) { requests.push(args); return nextResult; },
    },
    "@/lib/supabase/client": {
      getSupabaseBrowserClient: () => ({
        auth: { getSession: async () => ({ data: { session: { user: { id: "viewer" } } } }) },
        channel: () => ({
          on(_kind, _subscription, handler) { receive = handler; return this; },
          subscribe() { return this; },
        }),
        async removeChannel() {},
      }),
    },
  };
  const { NotificationToastListener: Toast } = load("src/components/notifications/NotificationToastListener.tsx", mocks);
  function flatten(element) {
    return Array.isArray(element) ? element.flatMap(flatten) : element?.props
      ? [element, ...flatten(element.props.children)] : [];
  }
  function render() {
    index = 0;
    const tree = Toast({ userId: "viewer" });
    for (const effect of pendingEffects.splice(0)) effect();
    return flatten(tree);
  }
  const notice = (id) => receive({ new: { id, user_id: "viewer", title: "Fixture", body: "Fixture" } });
  const view = () => render().find((node) => node.props.children === "View").props.onClick();
  render();
  await Promise.resolve();
  try {
    notice("dismissed");
    render().find((node) => node.props["aria-label"] === "Dismiss notification").props.onClick();
    assert.deepEqual(requests, []);
    notice("retry");
    await view();
    assert.deepEqual(navigation, []);
    assert.ok(render().some((node) => node.props.role === "alert" && node.props.children === "Read failed"));
    nextResult = { ok: true, href: "/orders/id" };
    await view();
    assert.deepEqual(requests, [["retry", true], ["retry", true]]);
    assert.deepEqual(navigation, ["/orders/id"]);
  } finally {
    for (const effect of effects) effect?.cleanup?.();
  }
});

test("standalone SQL and rollback verifier have exact body parity", () => {
  const sql = read("docs/sql/phase-ib-account-notifications.sql");
  const verify = read("docs/sql/phase-ib-account-notifications.verify.sql");
  assert.equal(sql.match(/^BEGIN;\n([\s\S]*?)^COMMIT;$/m)[1],
    verify.match(/^-- BEGIN EMBEDDED MIGRATION BODY\n([\s\S]*?)^-- END EMBEDDED MIGRATION BODY$/m)[1]);
  assert.match(verify, /\nROLLBACK;\s*$/);
  assert.match(sql, /DEFERRABLE INITIALLY DEFERRED/);
  assert.match(sql, /public\.is_order_payment_verified\(v_order\.id\)/);
});
