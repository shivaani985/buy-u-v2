import assert from "node:assert/strict";
import { spawn, spawnSync } from "node:child_process";
import { existsSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import { createServer } from "node:http";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { setTimeout as delay } from "node:timers/promises";

const chrome = [
  "C:/Program Files/Google/Chrome/Application/chrome.exe",
  "C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe",
].find(existsSync);
assert.ok(chrome, "An existing Chromium browser is required");

const users = Object.entries({ student: "student", staff: "staff", admin: "staff" }).map(([name, role], index) => ({
  id: "10000000-0000-4000-8000-00000000000" + index, name, role,
  email: name + (role === "student" ? "@iluv.ums.edu.my" : "@ums.edu.my"),
}));

let gate;
const api = createServer(async (request, response) => {
  const url = new URL(request.url, "http://localhost");
  const path = url.pathname;
  let user;
  try {
    const token = request.headers.authorization?.split(".")[1] ?? "";
    const { sub } = JSON.parse(Buffer.from(token, "base64url").toString());
    user = users.find((account) => account.id === sub);
  } catch {}
  const waiting = gate;
  const matchesGate = waiting && path === waiting.path
    && (!waiting.selectPrefix || url.searchParams.get("select")?.startsWith(waiting.selectPrefix));
  if (matchesGate) await waiting.promise;
  const result = path === "/auth/v1/user"
    ? user && { id: user.id, email: user.email, aud: "authenticated", role: "authenticated", email_confirmed_at: "2026-01-01T00:00:00Z", app_metadata: {}, user_metadata: {} }
    : path === "/rest/v1/profiles" && user
      ? { id: user.id, email: user.email, university_role: user.role, status: "active", full_name: user.name, display_name: user.name }
      : path === "/rest/v1/rpc/is_active_admin"
        ? user?.name === "admin"
        : [];
  const failed = matchesGate && waiting.fail;
  response.writeHead(failed ? 400 : result !== undefined ? 200 : 401, { "Content-Type": "application/json", "Content-Range": "*/0" });
  response.end(JSON.stringify(failed ? { message: "Local test data unavailable" } : result ?? { msg: "Sign in required" }));
});

const bind = (server) => new Promise((done) => server.listen(0, "127.0.0.1", done));
await bind(api);
const reservation = createServer();
await bind(reservation);
const port = reservation.address().port;
await new Promise((done) => reservation.close(done));
const base = "http://127.0.0.1:" + port;
const profile = mkdtempSync(join(tmpdir(), "buyu-skeleton-browser-"));
const env = {
  ...process.env, NEXT_PUBLIC_SUPABASE_URL: "http://127.0.0.1:" + api.address().port,
  NEXT_PUBLIC_SUPABASE_ANON_KEY: "local-skeleton-test", SUPABASE_SERVICE_ROLE_KEY: "local-skeleton-service",
  NEXT_TELEMETRY_DISABLED: "1",
};
const app = spawn(process.execPath, [resolve("node_modules/next/dist/bin/next"), "dev", "--webpack", "--hostname", "127.0.0.1", "--port", String(port)], {
  env, windowsHide: true,
});
let appLog = "";
app.stdout.on("data", (chunk) => { appLog += chunk; });
app.stderr.on("data", (chunk) => { appLog += chunk; });
const browser = spawn(chrome, ["--headless=new", "--disable-gpu", "--disable-background-networking", "--no-first-run",
  "--remote-debugging-port=0", "--user-data-dir=" + profile, "about:blank"], { windowsHide: true, stdio: "ignore" });

async function until(check, step) {
  const deadline = Date.now() + 45000;
  while (Date.now() < deadline) {
    if (await check()) return;
    await delay(100);
  }
  throw Error("Timed out: " + step);
}

let ws;
try {
  const portFile = join(profile, "DevToolsActivePort");
  await until(() => existsSync(portFile), "Chromium debugging");
  const debugPort = readFileSync(portFile, "utf8").split(/\r?\n/)[0];
  const tabs = await (await fetch("http://127.0.0.1:" + debugPort + "/json/list")).json();
  ws = new WebSocket(tabs.find((tab) => tab.type === "page").webSocketDebuggerUrl);
  await new Promise((done, fail) => {
    ws.addEventListener("open", done, { once: true });
    ws.addEventListener("error", fail, { once: true });
  });
  let sequence = 0;
  function cdp(method, params = {}) {
    const id = ++sequence;
    return new Promise((done, fail) => {
      const timer = setTimeout(() => {
        ws.removeEventListener("message", receive);
        fail(Error(method + " timed out"));
      }, method === "Page.navigate" ? 120000 : 45000);
      function receive(event) {
        const reply = JSON.parse(event.data);
        if (reply.id !== id) return;
        clearTimeout(timer);
        ws.removeEventListener("message", receive);
        if (reply.error) fail(Error(reply.error.message));
        else done(reply.result);
      }
      ws.addEventListener("message", receive);
      ws.send(JSON.stringify({ id, method, params }));
    });
  }
  async function evaluate(expression) {
    const result = await cdp("Runtime.evaluate", { expression, returnByValue: true });
    if (result.exceptionDetails) throw Error(result.exceptionDetails.exception?.description ?? result.exceptionDetails.text);
    return result.result.value;
  }
  async function login(name) {
    await cdp("Network.clearBrowserCookies");
    if (!name) return;
    const user = users.find((account) => account.name === name);
    const exp = Math.floor(Date.now() / 1000) + 3600;
    const payload = Buffer.from(JSON.stringify({ sub: user.id, exp, role: "authenticated" })).toString("base64url");
    const access_token = "e30." + payload + ".local";
    const cookie = Buffer.from(JSON.stringify({ access_token, refresh_token: "local", expires_at: exp, expires_in: 3600, user })).toString("base64url");
    await cdp("Network.setCookie", { name: "sb-127-auth-token", value: "base64-" + cookie, url: base });
  }
  async function viewport(width, reducedMotion) {
    await cdp("Emulation.setDeviceMetricsOverride", { width, height: 850, deviceScaleFactor: 1, mobile: width < 640 });
    await cdp("Emulation.setEmulatedMedia", { features: [{ name: "prefers-reduced-motion", value: reducedMotion ? "reduce" : "no-preference" }] });
  }
  const navigate = (route) => cdp("Page.navigate", { url: base + route });
  const visible = (selector) => evaluate("!!document.querySelector(" + JSON.stringify(selector) + ")?.getClientRects().length");
  async function scenario({ name, route, table, label, shell, width, reducedMotion, selectPrefix, fail = false, reload = false, viaLink = false }) {
    await login(name);
    await viewport(width, reducedMotion);
    const selector = '[data-skeleton="' + label + '"]';
    const promise = new Promise((done) => { gate = { path: "/rest/v1/" + table, promise: null, done, fail, selectPrefix }; });
    gate.promise = promise;
    try {
      if (viaLink) {
        const link = "document.querySelector('nav[aria-label=Primary] a[href=\"/marketplace\"]')";
        await until(() => evaluate("Object.keys(" + link + " ?? {}).some(key => key.startsWith('__reactProps$'))"), "marketplace link hydration");
        await evaluate(link + ".click()");
      } else if (reload) {
        await cdp("Page.reload", { ignoreCache: true });
      } else {
        await navigate(route);
      }
      await until(() => visible(selector), name + " " + route + " skeleton");
      if (shell) assert.ok(await visible(shell), name + " existing shell");
      const region = "document.querySelector(" + JSON.stringify(selector) + ").querySelector('[aria-busy=true]')";
      const bone = "getComputedStyle(" + region + ".querySelector('[class*=bone]'))";
      await until(() => evaluate(bone + ".backgroundColor !== 'rgba(0, 0, 0, 0)'"), "skeleton stylesheet");
      assert.equal(await evaluate(region + ".querySelectorAll('a, input, button, [tabindex]').length"), 0);
      assert.equal(await evaluate(region + ".innerText.trim()"), "");
      assert.ok(await evaluate("document.documentElement.scrollWidth <= innerWidth + 1"));
      const motion = await evaluate(bone + ".animationName");
      assert.equal(motion === "none", reducedMotion);
      if (label === "Marketplace") {
        assert.equal(await evaluate("getComputedStyle(document.querySelector('[data-skeleton=Marketplace] .bu-marketplace-grid')).gridTemplateColumns.split(' ').length"),
          width >= 1360 ? 5 : width >= 768 ? 3 : 2);
      }
    } finally {
      gate.done();
      gate = undefined;
    }
    await until(async () => !await visible(selector), route + " skeleton completion");
    console.log("PASS " + (name ?? "guest") + " " + route + " " + width + "px" + (fail ? " failed data response" : ""));
  }

  await until(async () => {
    try { const reply = await fetch(base + "/icon.png"); return reply.ok; } catch { return false; }
  }, "Next ready");

  await scenario({ route: "/", table: "listings", label: "marketplace previews", shell: "#landing-title", width: 1440, reducedMotion: false });
  assert.ok(await visible("#landing-title"));
  await scenario({ name: "student", route: "/", table: "listings", label: "campus categories and listings", width: 768, reducedMotion: false });
  assert.ok(await evaluate("document.body.innerText.includes('What are you looking for')"));
  await scenario({ name: "staff", route: "/", table: "listings", label: "campus categories and listings", width: 390, reducedMotion: true });
  assert.ok(await evaluate("document.body.innerText.includes('Support student businesses on campus.')"));
  assert.ok(await evaluate("!document.body.innerText.includes('Start Selling')"));
  for (const width of [1440, 768, 390]) {
    await scenario({ name: "staff", route: "/marketplace", table: "listings", label: "Marketplace", shell: "header", width, reducedMotion: width === 390, reload: width !== 1440, viaLink: width === 1440 });
  }
  assert.ok(await evaluate("document.body.innerText.includes('No matching campus listings')"));
  await scenario({ name: "student", route: "/marketplace", table: "listings", label: "Marketplace", width: 768, reducedMotion: false, fail: true, reload: true });
  await until(() => evaluate("document.body.innerText.includes('Unable to load live marketplace listings')"), "marketplace error state");
  await scenario({ name: "student", route: "/listings/missing-fixture", table: "listings", label: "listing details", width: 390, reducedMotion: true });
  await until(() => evaluate("document.body.innerText.includes('Listing or page not found')"), "listing not-found state");
  await scenario({ name: "student", route: "/seller/orders", table: "rpc/get_order_completion_mode", label: "seller orders", shell: 'aside[aria-label="Seller Hub sidebar"]', width: 1440, reducedMotion: false });
  await scenario({ name: "admin", route: "/admin/rewards", table: "rpc/admin_reward_coupon_campaigns", label: "admin Rewards", shell: "aside", width: 1440, reducedMotion: false });
  assert.ok(await evaluate("document.body.innerText.includes('Coupon campaigns')"));
  await login("staff");
  await navigate("/admin/rewards");
  await until(() => evaluate("document.body.innerText.includes('Administrator access required')"), "staff admin access denied");
  assert.equal(await visible('aside[aria-label="Buy-U Admin Console Sidebar"]'), false);

  await scenario({ name: "student", route: "/checkout", table: "cart_items", selectPrefix: "id,user_id,listing_id", label: "checkout review", width: 390, reducedMotion: true });
  await navigate("/marketplace?demo=1&q=Casio");
  await until(() => evaluate("document.body.innerText.includes('Casio FX-570EX ClassWiz Calculator')"), "search matched demo listing");
  const servicesTab = "Array.from(document.querySelectorAll('[role=tab]')).find(tab => tab.textContent.trim() === 'Services')";
  await until(() => evaluate("Object.keys(" + servicesTab + " ?? {}).some(key => key.startsWith('__reactProps$'))"), "category tabs hydration");
  await evaluate(servicesTab + ".click()");
  await until(() => evaluate(servicesTab + ".getAttribute('aria-selected') === 'true' && !document.body.innerText.includes('Casio FX-570EX ClassWiz Calculator')"), "services filter");
  await navigate("/listings/demo-101?demo=1");
  await until(() => evaluate("document.querySelector('h1')?.textContent.includes('Casio FX-570EX')"), "demo listing details");
  console.log("PASS safe checkout skeleton, Marketplace search/category filter and demo listing");
} catch (error) {
  console.error(appLog.slice(-4500));
  throw error;
} finally {
  gate?.done();
  ws?.close();
  for (const child of [browser, app]) {
    if (child.pid) spawnSync("taskkill.exe", ["/PID", String(child.pid), "/T", "/F"], { windowsHide: true, stdio: "ignore" });
  }
  api.closeAllConnections();
  await new Promise((done) => api.close(done));
  try { rmSync(profile, { recursive: true, force: true, maxRetries: 5, retryDelay: 250 }); }
  catch (error) { console.warn("Browser profile cleanup:", error.code); }
}
