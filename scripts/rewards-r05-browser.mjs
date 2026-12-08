import assert from "node:assert/strict";
import { execFile, spawn, spawnSync } from "node:child_process";
import { existsSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import { createServer } from "node:http";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import { promisify } from "node:util";

const psql = process.argv[2];
assert.ok(psql, "Usage: node scripts/rewards-r05-browser.mjs <psql-path>");
assert.equal(process.env.PGHOST, "127.0.0.1");
assert.match(process.env.PGDATABASE ?? "", /^rewards_r05_br_[a-f0-9]{8}$/);
const exec = promisify(execFile);
const flags = ["-X", "-w", "-qAt", "-v", "ON_ERROR_STOP=1", "-h", "127.0.0.1", "-p", process.env.PGPORT, "-d", process.env.PGDATABASE, "-U", "postgres"];
const literal = (v) => (v === null || v === undefined ? "NULL" : "'" + String(v).replaceAll("'", "''") + "'");
const sql = async (q) => (await exec(psql, [...flags, "-c", q], { windowsHide: true, timeout: 10000 })).stdout.trim();
const callAs = (role, q, sub) =>
  sql(`SET LOCAL ROLE ${role}; SELECT set_config('request.jwt.claims', ${literal(JSON.stringify({ role, sub }))}, true); ${q}`);
const checkedCall = async (role, q, sub) => (await callAs(role, q, sub)).split(/\r?\n/).at(-1);

const seeded = JSON.parse(await sql(`
  DO $$
  DECLARE
    v_admin uuid := '22222222-2222-4222-8222-222222222201';
    v_buyer uuid := '22222222-2222-4222-8222-222222222202';
    v_seller uuid := '22222222-2222-4222-8222-222222222203';
    v_l1 uuid := '22222222-2222-4222-8222-222222222204';
    v_ci1 uuid := '22222222-2222-4222-8222-222222222205';
    v_conv uuid := '22222222-2222-4222-8222-222222222206';
    v_offer uuid := '22222222-2222-4222-8222-222222222207';
    v_cat text := (SELECT id FROM public.categories LIMIT 1);
    v_area text := (SELECT id FROM public.collection_areas LIMIT 1);
    v_camp_ok uuid;
    v_camp_bad uuid;
    v_now timestamptz := clock_timestamp();
  BEGIN
    INSERT INTO auth.users (id, email, email_confirmed_at, raw_app_meta_data, raw_user_meta_data, aud, role) VALUES
      (v_admin, 'r05br.admin@ums.edu.my', v_now - interval '5 days', '{"is_admin":true}'::jsonb, '{"full_name":"R05 Admin","faculty":"FKI"}'::jsonb, 'authenticated', 'authenticated'),
      (v_buyer, 'r05br.buyer@iluv.ums.edu.my', v_now - interval '5 days', '{}'::jsonb, '{"full_name":"R05 Buyer","faculty":"FKI","matric_number":"BR059001"}'::jsonb, 'authenticated', 'authenticated'),
      (v_seller, 'r05br.seller@iluv.ums.edu.my', v_now - interval '5 days', '{}'::jsonb, '{"full_name":"R05 Seller","faculty":"FKI","matric_number":"SR059001"}'::jsonb, 'authenticated', 'authenticated');
    INSERT INTO public.admin_users (user_id, active) VALUES (v_admin, true) ON CONFLICT (user_id) DO UPDATE SET active = true;

    INSERT INTO public.listings (id, seller_id, title, description, kind, price_sen, quantity, reserved_quantity, status, category_id, collection_area_id, is_food, availability_mode)
    VALUES (v_l1, v_seller, 'Calculus Textbook', 'Clean pre-loved calculus textbook for browser checkout verification', 'pre_loved', 2000, 5, 1, 'published', v_cat, v_area, false, 'ready');

    INSERT INTO public.cart_items (id, user_id, listing_id, quantity) VALUES (v_ci1, v_buyer, v_l1, 1);
    INSERT INTO public.conversations (id, member_a, member_b) VALUES (v_conv, LEAST(v_buyer, v_seller), GREATEST(v_buyer, v_seller));
    INSERT INTO public.offers (id, conversation_id, listing_id, buyer_id, seller_id, offer_price_sen, status, proposed_by, reservation_expires_at)
    VALUES (v_offer, v_conv, v_l1, v_buyer, v_seller, 1500, 'accepted', v_buyer, v_now + interval '25 minutes');

    CREATE OR REPLACE VIEW buyu_rewards.initial_points_activation AS SELECT (clock_timestamp() - interval '1 day') AS cutoff;
    CREATE OR REPLACE FUNCTION buyu_rewards.policy()
    RETURNS TABLE (rule_version integer, points_capture boolean, coupon_issuance boolean, discounted_checkout boolean, points_cutoff timestamptz)
    LANGUAGE sql STABLE SET search_path = pg_catalog AS $p$
      SELECT 1, true, true, true, (SELECT cutoff FROM buyu_rewards.initial_points_activation);
    $p$;

    PERFORM set_config('request.jwt.claims', json_build_object('sub', v_admin::text, 'role', 'authenticated')::text, true);
    PERFORM set_config('request.jwt.claim.sub', v_admin::text, true);
    v_camp_ok := public.save_reward_coupon_campaign(NULL, 'RM3 Pre-loved Promo', 'Eligible', 300, 1500, 0, 10, 5, 3000, v_now - interval '1 hour', v_now + interval '5 days', 5::smallint, ARRAY['pre_loved']::text[], 'active', 'Browser test eligible');
    v_camp_bad := public.save_reward_coupon_campaign(NULL, 'RM5 Business Only', 'Ineligible', 500, 1000, 0, 10, 5, 5000, v_now - interval '1 hour', v_now + interval '5 days', 5::smallint, ARRAY['business']::text[], 'active', 'Browser test ineligible');

    PERFORM set_config('request.jwt.claims', json_build_object('sub', v_buyer::text, 'role', 'authenticated')::text, true);
    PERFORM set_config('request.jwt.claim.sub', v_buyer::text, true);
    PERFORM public.issue_reward_coupon(v_camp_ok, gen_random_uuid());
    PERFORM public.issue_reward_coupon(v_camp_bad, gen_random_uuid());
  END $$;
  SELECT json_build_object(
    'buyer', '22222222-2222-4222-8222-222222222202',
    'seller', '22222222-2222-4222-8222-222222222203',
    'listing', '22222222-2222-4222-8222-222222222204',
    'cartItem', '22222222-2222-4222-8222-222222222205',
    'conversation', '22222222-2222-4222-8222-222222222206',
    'offer', '22222222-2222-4222-8222-222222222207',
    'areaName', (SELECT name FROM public.collection_areas LIMIT 1),
    'areaId', (SELECT id FROM public.collection_areas LIMIT 1),
    'expiresAt', (SELECT reservation_expires_at FROM public.offers WHERE id = '22222222-2222-4222-8222-222222222207')
  )::text;
`));

const buyerUser = {
  id: seeded.buyer,
  email: "r05br.buyer@iluv.ums.edu.my",
  email_confirmed_at: new Date(Date.now() - 86400000).toISOString(),
  app_metadata: { is_admin: false },
  user_metadata: { full_name: "R05 Buyer", faculty: "FKI", matric_number: "BR059001" },
  aud: "authenticated",
  role: "authenticated",
};
const buyerProfile = { id: seeded.buyer, full_name: "R05 Buyer", email: buyerUser.email, university_role: "student", status: "active", avatar_path: null, shop_name: null, shop_logo_path: null };
const sellerProfile = { id: seeded.seller, full_name: "R05 Seller", email: "r05br.seller@iluv.ums.edu.my", university_role: "student", status: "active", avatar_path: null, shop_name: "Campus Books", shop_logo_path: null };
const listingRow = {
  id: seeded.listing, seller_id: seeded.seller, title: "Calculus Textbook", kind: "pre_loved",
  price_sen: 2000, quantity: 5, reserved_quantity: 1, status: "published", has_variants: false,
  image_paths: [], collection_area_id: seeded.areaId, is_food: false, availability_mode: "ready",
  pickup_window_start: null, pickup_window_end: null, preorder_close_at: null, food_event_closed_at: null,
  packaged_food_acknowledged: false, pickup_note: "Library lobby", accepting_requests: true, service_mode: null,
  collection_areas: { id: seeded.areaId, name: seeded.areaName },
  seller: sellerProfile,
};

const api = createServer(async (req, res) => {
  const url = new URL(req.url, "http://127.0.0.1");
  const path = url.pathname;
  const accept = String(req.headers.accept ?? "");
  const wantObject = accept.includes("application/vnd.pgrst.object+json");
  const json = (data, status = 200) => {
    const body = wantObject && Array.isArray(data) ? (data[0] ?? null) : data;
    res.writeHead(status, { "content-type": "application/json" });
    res.end(JSON.stringify(body));
  };
  if (path === "/auth/v1/user") return json(buyerUser);
  if (path === "/rest/v1/profiles") {
    const q = url.search;
    if (q.includes(seeded.seller) && !q.includes(seeded.buyer)) return json([sellerProfile]);
    if (q.includes(seeded.seller) && q.includes(seeded.buyer)) return json([buyerProfile, sellerProfile]);
    return json([buyerProfile]);
  }
  if (path === "/rest/v1/cart_items") {
    return json([{
      id: seeded.cartItem, user_id: seeded.buyer, listing_id: seeded.listing, variant_id: null,
      quantity: 1, food_schedule: null, created_at: new Date().toISOString(),
      listings: listingRow, listing_variants: null,
    }]);
  }
  if (path === "/rest/v1/listings") return json([listingRow]);
  if (path === "/rest/v1/collection_areas") return json([{ id: seeded.areaId, name: seeded.areaName }]);
  if (path === "/rest/v1/conversations") {
    return json([{
      id: seeded.conversation, member_a: seeded.buyer, member_b: seeded.seller, listing_id: seeded.listing,
      last_message_at: new Date().toISOString(), last_message_preview: "Offer accepted!", created_at: new Date().toISOString(),
      member_a_last_read_at: null, member_b_last_read_at: null,
    }]);
  }
  if (path === "/rest/v1/offers") {
    return json([{
      id: seeded.offer, conversation_id: seeded.conversation, listing_id: seeded.listing, variant_id: null,
      buyer_id: seeded.buyer, seller_id: seeded.seller, offer_price_sen: 1500, status: "accepted",
      proposed_by: seeded.buyer, reservation_expires_at: seeded.expiresAt, reservation_released_at: null,
      order_id: null, created_at: new Date().toISOString(), listing: listingRow,
    }]);
  }
  if (path === "/rest/v1/messages") {
    return json([{
      id: "22222222-2222-4222-8222-222222222299", conversation_id: seeded.conversation,
      sender_id: seeded.seller, body: "Offer accepted", message_type: "offer",
      offer_id: seeded.offer, created_at: new Date().toISOString(),
    }]);
  }
  if (path === "/rest/v1/rpc/is_active_admin") return json(false);
  if (path === "/rest/v1/rpc/get_checkout_reward_coupons") {
    const chunks = [];
    for await (const c of req) chunks.push(c);
    const input = JSON.parse(Buffer.concat(chunks).toString() || "{}");
    const cartIds = Array.isArray(input.p_cart_item_ids)
      ? `ARRAY[${input.p_cart_item_ids.map(literal).join(",")}]::uuid[]`
      : "NULL::uuid[]";
    const offerId = input.p_offer_id ? `${literal(input.p_offer_id)}::uuid` : "NULL::uuid";
    const out = await checkedCall("authenticated", `SELECT public.get_checkout_reward_coupons(${cartIds}, ${offerId});`, seeded.buyer);
    return json(JSON.parse(out));
  }
  return json([]);
});

await new Promise((r) => api.listen(0, "127.0.0.1", r));
const holder = createServer();
await new Promise((r) => holder.listen(0, "127.0.0.1", r));
const appPort = holder.address().port;
await new Promise((r) => holder.close(r));
const base = `http://127.0.0.1:${appPort}`;
const browserPath = [
  "C:/Program Files/Google/Chrome/Application/chrome.exe",
  "C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe",
].find(existsSync);
assert.ok(browserPath, "Chromium browser required");
const profile = mkdtempSync(join(tmpdir(), "buyu-r05-browser-"));
const childEnv = { ...process.env };
delete childEnv.PGPASSWORD;
const next = spawn(process.execPath, [resolve("node_modules/next/dist/bin/next"), "dev", "--webpack", "--hostname", "127.0.0.1", "--port", String(appPort)], {
  env: { ...childEnv, NEXT_PUBLIC_SUPABASE_URL: `http://127.0.0.1:${api.address().port}`, NEXT_PUBLIC_SUPABASE_ANON_KEY: "local-r05-key", SUPABASE_SERVICE_ROLE_KEY: "", NEXT_TELEMETRY_DISABLED: "1" },
  windowsHide: true,
});
let nextLog = "";
next.stdout.on("data", (d) => (nextLog += d));
next.stderr.on("data", (d) => (nextLog += d));
const browser = spawn(browserPath, ["--headless=new", "--disable-gpu", "--no-first-run", "--disable-background-networking", "--remote-debugging-port=0", "--user-data-dir=" + profile, "about:blank"], {
  windowsHide: true, stdio: "ignore", env: childEnv,
});

async function until(fn, label, ms = 40000) {
  const end = Date.now() + ms;
  while (Date.now() < end) {
    const v = await fn();
    if (v) return v;
    await delay(100);
  }
  throw new Error("Timed out: " + label);
}

let ws;
try {
  await until(() => /Ready in/.test(nextLog) && !next.exitCode, "Next startup", 60000);
  const portFile = join(profile, "DevToolsActivePort");
  await until(() => existsSync(portFile), "Chromium DevTools");
  const debugPort = readFileSync(portFile, "utf8").split(/\r?\n/)[0];
  const tabs = await (await fetch(`http://127.0.0.1:${debugPort}/json/list`)).json();
  ws = new WebSocket(tabs.find((t) => t.type === "page").webSocketDebuggerUrl);
  await new Promise((ok, fail) => { ws.addEventListener("open", ok, { once: true }); ws.addEventListener("error", fail, { once: true }); });
  const pending = new Map();
  let seq = 0;
  ws.addEventListener("message", (ev) => {
    const msg = JSON.parse(ev.data);
    const p = pending.get(msg.id);
    if (!p) return;
    pending.delete(msg.id);
    if (msg.error) p.fail(new Error(msg.error.message));
    else p.ok(msg.result);
  });
  const cdp = (method, params = {}) => new Promise((ok, fail) => { const id = ++seq; pending.set(id, { ok, fail }); ws.send(JSON.stringify({ id, method, params })); });
  const evalJs = async (expression) => {
    const r = await cdp("Runtime.evaluate", { expression, awaitPromise: true, returnByValue: true });
    if (r.exceptionDetails) throw new Error(r.exceptionDetails.text);
    return r.result.value;
  };
  await cdp("Page.enable");
  await cdp("Network.enable");
  const exp = Math.floor(Date.now() / 1000) + 3600;
  const tok = "e30." + Buffer.from(JSON.stringify({ sub: seeded.buyer, exp, role: "authenticated" })).toString("base64url") + ".test";
  const cookieVal = "base64-" + Buffer.from(JSON.stringify({ access_token: tok, refresh_token: "local", expires_at: exp, expires_in: 3600, token_type: "bearer", user: buyerUser })).toString("base64url");
  await cdp("Network.setCookie", { name: "sb-127-auth-token", value: cookieVal, url: base });

  // 1. Genuine /checkout flow: verify RM 21.00 initial total, select RM 3.00 coupon -> RM 18.00, ineligible coupon shown disabled
  await cdp("Emulation.setDeviceMetricsOverride", { width: 1440, height: 960, mobile: false, deviceScaleFactor: 1 });
  await cdp("Page.navigate", { url: base + "/checkout" });
  await until(() => evalJs(`document.body && document.body.innerText.includes("Calculus Textbook") && document.body.innerText.includes("RM3 Pre-loved Promo")`), "/checkout rendered with coupons");
  assert.equal(await evalJs(`document.body.innerText.includes("RM 21.00")`), true, "Expected RM 21.00 before coupon");
  await until(async () => {
    await evalJs(`Array.from(document.querySelectorAll("button")).find(b => b.textContent.includes("RM3 Pre-loved Promo") && !b.disabled)?.click(); true`);
    return evalJs(`document.body.innerText.includes("RM 18.00")`);
  }, "Discounted checkout total RM 18.00");
  await evalJs(`document.querySelector("details summary")?.click(); true`);
  await until(() => evalJs(`document.body.innerText.includes("RM5 Business Only") && document.body.innerText.includes("No eligible listing types")`), "Ineligible coupon and reason displayed");
  assert.equal(await evalJs(`document.documentElement.scrollWidth <= window.innerWidth + 1`), true, "Checkout desktop no horizontal overflow");
  await cdp("Emulation.setDeviceMetricsOverride", { width: 390, height: 844, mobile: true, deviceScaleFactor: 1 });
  await delay(150);
  assert.equal(await evalJs(`document.documentElement.scrollWidth <= window.innerWidth + 1`), true, "Checkout mobile no horizontal overflow");

  // 2. Genuine /messages negotiated-offer coupon flow: RM 15.00 offer + Apply Rewards coupon -> RM 3.00 OFF selected
  await cdp("Emulation.setDeviceMetricsOverride", { width: 1440, height: 960, mobile: false, deviceScaleFactor: 1 });
  await cdp("Page.navigate", { url: `${base}/messages?c=${seeded.conversation}` });
  await until(() => evalJs(`document.body && document.body.innerText.includes("RM 15.00") && document.body.innerText.includes("Pay with ToyyibPay FPX")`), "/messages rendered accepted OfferCard");
  await until(async () => {
    await evalJs(`Array.from(document.querySelectorAll("button")).find(b => /Apply Rewards coupon/i.test(b.textContent) && !b.disabled)?.click(); true`);
    return evalJs(`document.body.innerText.includes("RM3 Pre-loved Promo")`);
  }, "OfferCard loaded coupons from get_checkout_reward_coupons");
  await until(async () => {
    await evalJs(`Array.from(document.querySelectorAll("button")).find(b => b.textContent.includes("RM3 Pre-loved Promo") && !b.disabled)?.click(); true`);
    return evalJs(`Boolean(Array.from(document.querySelectorAll("button[aria-pressed='true']")).find(b => b.textContent.includes("RM3 Pre-loved Promo")))`);
  }, "OfferCard selected RM3 Pre-loved Promo coupon");
  assert.equal(await evalJs(`document.documentElement.scrollWidth <= window.innerWidth + 1`), true, "Offer desktop no horizontal overflow");
  await cdp("Emulation.setDeviceMetricsOverride", { width: 390, height: 844, mobile: true, deviceScaleFactor: 1 });
  await delay(150);
  assert.equal(await evalJs(`document.documentElement.scrollWidth <= window.innerWidth + 1`), true, "Offer mobile no horizontal overflow");

  console.log("R05_BROWSER_CHECKOUT_AND_OFFER_PASS");
} catch (err) {
  console.error(nextLog.slice(-4000));
  throw err;
} finally {
  ws?.close();
  for (const c of [browser, next]) {
    if (c.pid) spawnSync("taskkill.exe", ["/PID", String(c.pid), "/T", "/F"], { windowsHide: true, stdio: "ignore" });
  }
  api.closeAllConnections();
  await new Promise((r) => api.close(r));
  try { rmSync(profile, { recursive: true, force: true, maxRetries: 5, retryDelay: 250 }); } catch {}
}
