import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import * as jsxRuntime from "react/jsx-runtime";
import ts from "typescript";

const read = (path) => readFileSync(new URL(`../${path}`, import.meta.url), "utf8").replaceAll("\r\n", "\n");
const client = ts.transpileModule(read("src/components/notifications/NotificationsClient.tsx"), {
  compilerOptions: { module: ts.ModuleKind.CommonJS, jsx: ts.JsxEmit.ReactJSX },
}).outputText;
const sharedClient = ts.transpileModule(read("src/lib/notifications-client.ts"), {
  compilerOptions: { module: ts.ModuleKind.CommonJS },
}).outputText;

function notificationButtons(mark, events) {
  const exports = {};
  const action = {};
  const readEvent = "buyu:notifications-read";
  const browser = { dispatchEvent: (event) => events.push(event.type) };
  new Function("exports", "require", "window", "localStorage", sharedClient)(action, (id) => ({
    "@/app/marketplace-actions": { markNotificationsReadAction: mark },
    "@/lib/notifications": { NOTIFICATIONS_READ_EVENT: readEvent },
  })[id], browser, { setItem: () => {} });
  const mocks = {
    react: { useState: (value) => [value, () => {}], useRef: (current) => ({ current }) },
    "react/jsx-runtime": jsxRuntime,
    "next/navigation": { useRouter: () => ({ push: (href) => events.push(href), refresh: () => events.push("refresh") }) },
    "next/link": { default: () => null },
    "@/lib/notifications-client": action,
    "@/lib/notifications": {
      formatNotificationTime: () => "Now",
      notificationPageHref: () => "/notifications",
      safeNotificationHref: (href) => href,
    },
    "lucide-react": new Proxy({}, { get: () => () => null }),
  };
  const evaluate = new Function("exports", "require", "window", client);
  evaluate(exports, (id) => mocks[id], browser);
  const tree = exports.NotificationsClient({
    items: [{ id: "notice", kind: "refund_approved", title: "Refund", body: "Approved", href: "/orders/id#dispute", readAt: null }],
    unread: false, unreadCount: 120, nextCursor: null,
  });
  function flatten(element) {
    return Array.isArray(element) ? element.flatMap(flatten) : element?.props
      ? [element, ...flatten(element.props.children)] : [];
  }
  const buttons = flatten(tree).filter((element) => element.type === "button");
  return {
    view: buttons.find((element) => element.props.children === "View").props.onClick,
    one: buttons.find((element) => element.props.children === "Mark Read" || element.props["aria-label"] === "Mark as read").props.onClick,
    all: buttons.find((element) => flatten(element).some((child) => child.props.children === "Mark All Read")).props.onClick,
  };
}

test("View waits for confirmed read before syncing or navigating and suppresses duplicate clicks", async () => {
  const events = [];
  let finish;
  const settled = new Promise((resolve) => { finish = resolve; });
  const { view } = notificationButtons((id) => { events.push(id); return settled; }, events);
  const click = view();
  await view();
  assert.deepEqual(events, ["notice"]);
  finish({ ok: true, href: "/orders/id#dispute" });
  await click;
  assert.deepEqual(events, ["notice", "buyu:notifications-read", "/orders/id#dispute"]);
});

test("failed reads leave navigation and badges alone, and manual read controls refresh after success", async () => {
  const events = [];
  await notificationButtons(async () => ({ ok: false }), events).view();
  assert.deepEqual(events, []);
  const buttons = notificationButtons(async (id) => { events.push(id); return { ok: true }; }, events);
  await buttons.one();
  await buttons.all();
  assert.deepEqual(events, ["notice", "buyu:notifications-read", "refresh", null, "buyu:notifications-read", "refresh"]);
  assert.match(read("src/app/marketplace-actions.ts"), /\.select\("read_at,href,kind"\)\.eq\("id", notificationId\)\.maybeSingle\(\)/);
  assert.match(read("src/components/layout/SiteHeader.tsx"), /addEventListener\(NOTIFICATIONS_READ_EVENT, invalidate\)/);
});

test("stale destinations keep the user in the inbox after a confirmed read", async () => {
  const events = [];
  await notificationButtons(async () => ({ ok: true, href: null }), events).view();
  assert.deepEqual(events, ["buyu:notifications-read", "refresh"]);
});

test("review verification embeds the standalone migration and resolution is gated in the UI", () => {
  const m = read("docs/sql/phase-f08e-r-review-notifications.sql");
  const v = read("docs/sql/phase-f08e-r-review-notifications.verify.sql");
  assert.equal(m.match(/^BEGIN;\n([\s\S]*?)^COMMIT;$/m)[1],
    v.match(/^-- BEGIN EMBEDDED MIGRATION BODY\n([\s\S]*?)^-- END EMBEDDED MIGRATION BODY$/m)[1]);
  const panel = read("src/components/admin/AdminDisputesClient.tsx");
  assert.match(panel, /if \(busyId \|\| d\.status !== "under_review"\) return/);
  assert.match(panel, /if \(review\) setSavedReviews/);
});
