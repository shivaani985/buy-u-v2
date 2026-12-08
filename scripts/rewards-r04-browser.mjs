import assert from "node:assert/strict";
import { execFile, spawn, spawnSync } from "node:child_process";
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { createServer } from "node:http";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import { promisify } from "node:util";

const psql = process.argv[2];
assert.equal(process.env.PGHOST, "127.0.0.1");
assert.match(process.env.PGDATABASE ?? "", /^rewards_r04_[a-f0-9]{8}$/);
assert.match(process.env.PGPORT ?? "", /^\d+$/);
const exec = promisify(execFile);
const flags = ["-X", "-w", "-qAt", "-v", "ON_ERROR_STOP=1", "-v", "VERBOSITY=verbose",
  "-h", "127.0.0.1", "-p", process.env.PGPORT, "-d", process.env.PGDATABASE, "-U", "postgres"];
const literal = (value) => value === null ? "NULL" : "'" + String(value).replaceAll("'", "''") + "'";
async function sql(query) {
  return (await exec(psql, [...flags, "-c", query], { windowsHide: true, timeout: 10000 })).stdout.trim();
}
const callAs = (sqlRole, query, user) => sql("SET LOCAL ROLE " + sqlRole + "; SELECT set_config('request.jwt.claims'," +
  literal(JSON.stringify({ role: sqlRole, sub: user })) + ",true); " + query);
const checkedCall = async (sqlRole, query, user) => (await callAs(sqlRole, query, user)).split(/\r?\n/).at(-1);
assert.equal(await sql("SELECT host(inet_server_addr()),current_database();"), "127.0.0.1|" + process.env.PGDATABASE);

const fixture = readFileSync("docs/sql/rewards-r03-coupons.verify.sql", "utf8").split("-- BEGIN FIXTURE HELPERS")[1].split("-- END FIXTURE HELPERS")[0];
const testPolicy = (enabled) => `
CREATE OR REPLACE FUNCTION buyu_rewards.policy()
RETURNS TABLE (rule_version integer, points_capture boolean, coupon_issuance boolean, discounted_checkout boolean, points_cutoff timestamptz)
LANGUAGE sql STABLE SET search_path = pg_catalog AS $$
  SELECT 1, true, ${enabled}, false, cutoff FROM buyu_rewards.initial_points_activation;
$$;`;
const testAccounts = JSON.parse(await sql(fixture + `
CREATE VIEW buyu_rewards.initial_points_activation AS SELECT now()-interval '1 day' AS cutoff;
${testPolicy("true")}
CREATE TABLE public.r04_test_accounts AS SELECT pg_temp.member() AS student, pg_temp.member('staff') AS staff,
  pg_temp.member('admin') AS admin, pg_temp.member('student',false) AS unverified;
DO $$
DECLARE a public.r04_test_accounts;
BEGIN
  SELECT * INTO STRICT a FROM public.r04_test_accounts;
  PERFORM pg_temp.actor(a.admin);
  PERFORM public.adjust_reward_points(a.student,250,a.student,'Browser fixture credit');
  PERFORM public.adjust_reward_points(a.staff,-20,a.staff,'Browser fixture debit');
  PERFORM public.save_reward_coupon_campaign(NULL,'Campus RM1','Local browser fixture',100,500,200,5,1,500,
    now()-interval '1 day',now()+interval '5 days',3::smallint,ARRAY['pre_loved','business'],'active','Local browser fixture');
  PERFORM public.save_reward_coupon_campaign(NULL,'Campus Free','Local browser fixture',100,500,0,5,1,500,
    now()-interval '1 day',now()+interval '5 days',3::smallint,ARRAY['business'],'active','Local browser fixture');
END;
$$;
SELECT to_jsonb(a) FROM public.r04_test_accounts a;
`));
const { student, staff, admin, unverified } = testAccounts;
const readCall = "SELECT public.get_my_rewards();";
assert.equal(JSON.parse(await checkedCall("authenticated", readCall, student)).balance, 250);
assert.equal(JSON.parse(await checkedCall("authenticated", readCall, staff)).balance, -20);
assert.equal(JSON.parse(await checkedCall("authenticated", "SELECT public.admin_reward_audit();", admin)).entries.length, 4);
for (const role of ["anon", "service_role"]) {
  for (const query of [readCall, "SELECT public.admin_reward_audit();", "SELECT public.issue_confirmed_reward_coupon(NULL,NULL,NULL);"]) {
    await assert.rejects(checkedCall(role, query, student), /permission denied/);
  }
}
await assert.rejects(checkedCall("authenticated", readCall, unverified), /Ineligible Rewards member/);
await assert.rejects(checkedCall("authenticated", "SELECT public.admin_reward_audit();", student), /Active administrator required/);
await assert.rejects(checkedCall("authenticated", "SELECT public.get_my_rewards(-12,0,0);", student), /Invalid Rewards page offset/);
await assert.rejects(checkedCall("authenticated", "SELECT count(*) FROM buyu_rewards.reward_point_ledger;", student), /permission denied/);
const offered = JSON.parse(await checkedCall("authenticated", readCall, student)).campaigns.find((c) => c.points_cost === 200);
const terms = Object.fromEntries(["discount_sen", "minimum_spend_sen", "points_cost", "validity_days", "eligible_listing_types", "ends_at"]
  .map((field) => [field, offered[field]]));
const staleQuote = literal(JSON.stringify({ ...terms, points_cost: 190 }));
await assert.rejects(checkedCall("authenticated", "SELECT public.issue_confirmed_reward_coupon(" +
  literal(offered.id) + ",gen_random_uuid()," + staleQuote + ");", student), /Coupon terms changed/);
assert.equal(JSON.parse(await checkedCall("authenticated", readCall, student)).balance, 250);
console.log("PASS PostgreSQL identity isolation, role grants, protected tables and bounded paging");

const testUsers = Object.fromEntries(Object.entries(testAccounts).map(([name, id]) => {
  const email = name + (name === "staff" || name === "admin" ? "@ums.edu.my" : "@iluv.ums.edu.my");
  const user = {
    id, email, role: "authenticated", aud: "authenticated", created_at: "2026-01-01T00:00:00Z",
    email_confirmed_at: name === "unverified" ? null : "2026-01-01T00:00:00Z", app_metadata: {}, user_metadata: {},
  };
  return [name, { user, profile: { id, email, full_name: "Test " + name, display_name: "Test " + name,
    university_role: name === "admin" || name === "staff" ? "staff" : "student", status: "active",
    avatar_url: null, created_at: user.created_at } }];
}));
const memberById = new Map(Object.values(testUsers).map((member) => [member.user.id, member]));

const rpcParameters = {
  get_my_rewards: ["p_catalog_offset:integer", "p_wallet_offset:integer", "p_history_offset:integer"],
  admin_reward_audit: ["p_offset:integer"],
  admin_reward_coupon_campaigns: [],
  reward_coupon_presets: [],
  issue_confirmed_reward_coupon: ["p_campaign:uuid", "p_request_key:uuid", "p_terms:jsonb"],
  adjust_reward_points: ["p_member:uuid", "p_delta:integer", "p_request_key:uuid", "p_reason:text"],
  save_reward_coupon_campaign: ["p_id:uuid", "p_name:text", "p_description:text", "p_discount_sen:integer",
    "p_minimum_spend_sen:integer", "p_points_cost:bigint", "p_issuance_limit:integer", "p_per_account_limit:integer",
    "p_budget_sen:bigint", "p_starts_at:timestamptz", "p_ends_at:timestamptz", "p_validity_days:smallint",
    "p_listing_types:text[]", "p_status:text", "p_reason:text"],
};
const listRpcs = new Set(["admin_reward_coupon_campaigns", "reward_coupon_presets"]);
let failRead = false;
const api = createServer(async (req, res) => {
  function json(value, status = 200) {
    res.writeHead(status, { "Content-Type": "application/json", "Content-Range": "*/0" });
    res.end(JSON.stringify(value));
  }
  const path = new URL(req.url, "http://127.0.0.1").pathname;
  const token = req.headers.authorization?.split(".")[1];
  let member;
  try { member = memberById.get(JSON.parse(Buffer.from(token ?? "", "base64url").toString()).sub); } catch {}
  if (path === "/auth/v1/user") return member ? json(member.user) : json({ msg: "Local sign-in required" }, 401);
  if (path === "/rest/v1/profiles") return json(member ? [member.profile] : []);
  const name = path.match(/^\/rest\/v1\/rpc\/([a-z_]+)$/)?.[1];
  if (name === "is_active_admin") return json(member?.user.id === admin);
  if (!name || !Object.hasOwn(rpcParameters, name)) return json([]);
  if (!member) return json({ message: "Local sign-in required" }, 401);
  if (failRead && name === "get_my_rewards") return json({ message: "Synthetic unavailable response" }, 503);
  try {
    const chunks = [];
    for await (const chunk of req) chunks.push(chunk);
    const input = JSON.parse(Buffer.concat(chunks).toString() || "{}");
    const args = rpcParameters[name].map((pair) => {
      const [key, type] = pair.split(":");
      const value = input[key] ?? null;
      const sqlValue = Array.isArray(value) ? "ARRAY[" + value.map(literal).join(",") + "]"
        : literal(type === "jsonb" ? JSON.stringify(value) : value);
      return sqlValue + "::" + type;
    });
    const invocation = "public." + name + "(" + args.join(",") + ")";
    const query = listRpcs.has(name) ? "SELECT coalesce(jsonb_agg(to_jsonb(x)), '[]'::jsonb) FROM " + invocation + " x;"
      : "SELECT to_jsonb(" + invocation + ");";
    return json(JSON.parse(await checkedCall("authenticated", query, member.user.id)));
  } catch (error) {
    const message = /ERROR:\s+[0-9A-Z]{5}:\s+(.*)/.exec(error.stderr ?? "")?.[1] ?? "Local SQL adapter error";
    return json({ message }, 400);
  }
});
await new Promise((accept) => api.listen(0, "127.0.0.1", accept));
const appPortHolder = createServer();
await new Promise((accept) => appPortHolder.listen(0, "127.0.0.1", accept));
const appPort = appPortHolder.address().port;
await new Promise((accept) => appPortHolder.close(accept));
const base = "http://127.0.0.1:" + appPort;
const browserPath = [
  "C:/Program Files/Google/Chrome/Application/chrome.exe",
  "C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe",
].find(existsSync);
assert.ok(browserPath, "An existing Chromium browser is required");
const profile = mkdtempSync(join(tmpdir(), "buyu-r04-browser-"));
const childEnv = { ...process.env };
delete childEnv.PGPASSWORD;
const next = spawn(process.execPath, [resolve("node_modules/next/dist/bin/next"), "dev", "--webpack", "--hostname", "127.0.0.1", "--port", String(appPort)], {
  env: { ...childEnv, NEXT_PUBLIC_SUPABASE_URL: "http://127.0.0.1:" + api.address().port, NEXT_PUBLIC_SUPABASE_ANON_KEY: "local-r04-public-key",
    SUPABASE_SERVICE_ROLE_KEY: "", NEXT_TELEMETRY_DISABLED: "1" },
  windowsHide: true,
});
let nextLog = "";
next.stdout.on("data", (chunk) => { nextLog += chunk; });
next.stderr.on("data", (chunk) => { nextLog += chunk; });
const browser = spawn(browserPath, ["--headless=new", "--disable-gpu", "--no-first-run", "--disable-background-networking",
  "--remote-debugging-port=0", "--user-data-dir=" + profile, "about:blank"], { windowsHide: true, stdio: "ignore", env: childEnv });

async function until(check, milestone, timeout = 40000) {
  const deadline = Date.now() + timeout;
  while (Date.now() < deadline) {
    const result = await check();
    if (result) return result;
    await delay(100);
  }
  throw Error("Timed out: " + milestone);
}
let connection;
try {
  await until(() => /Ready in/.test(nextLog) && !next.exitCode, "Next startup", 60000);
  const portFile = join(profile, "DevToolsActivePort");
  await until(() => existsSync(portFile), "Chromium debugging");
  const debugPort = readFileSync(portFile, "utf8").split(/\r?\n/)[0];
  const tabs = await (await fetch("http://127.0.0.1:" + debugPort + "/json/list")).json();
  connection = new WebSocket(tabs.find((tab) => tab.type === "page").webSocketDebuggerUrl);
  await new Promise((ready, fail) => {
    connection.addEventListener("open", ready, { once: true });
    connection.addEventListener("error", fail, { once: true });
  });
  const inflight = new Map();
  let id = 0;
  connection.addEventListener("message", (event) => {
    const reply = JSON.parse(event.data);
    const pending = inflight.get(reply.id);
    if (!pending) return;
    inflight.delete(reply.id);
    pending(reply);
  });
  function cdp(method, params = {}) {
    const idForRequest = ++id;
    return new Promise((accept, fail) => {
      const timer = setTimeout(() => { inflight.delete(idForRequest); fail(Error(method + " timed out")); },
        method === "Page.navigate" ? 120000 : 15000);
      inflight.set(idForRequest, (reply) => {
        clearTimeout(timer);
        if (reply.error) fail(Error(JSON.stringify(reply.error)));
        else accept(reply.result);
      });
      connection.send(JSON.stringify({ id: idForRequest, method, params }));
    });
  }
  async function evaluate(expression) {
    const res = await cdp("Runtime.evaluate", { expression, returnByValue: true, awaitPromise: true });
    if (res.exceptionDetails) throw Error(res.exceptionDetails.exception?.description ?? res.exceptionDetails.text);
    return res.result.value;
  }
  const bodyHas = (text) => evaluate("document.body?.innerText.includes(" + JSON.stringify(text) + ")");
  async function see(text) {
    await until(() => bodyHas(text), text);
  }
  async function go(path, text) {
    await cdp("Page.navigate", { url: base + path });
    if (text) await see(text);
  }
  async function viewport(width, height, mobile) {
    await cdp("Emulation.setDeviceMetricsOverride", { width, height, mobile, deviceScaleFactor: 1 });
  }
  async function login(name) {
    await cdp("Network.clearBrowserCookies");
    if (!name) return;
    const { user } = testUsers[name];
    const exp = Math.floor(Date.now() / 1000) + 3600;
    const token = "e30." + Buffer.from(JSON.stringify({ sub: user.id, exp, role: "authenticated" })).toString("base64url") + ".test";
    const value = "base64-" + Buffer.from(JSON.stringify({ access_token: token, refresh_token: "local-refresh-token",
      expires_at: exp, expires_in: 3600, token_type: "bearer", user })).toString("base64url");
    await cdp("Network.setCookie", { name: "sb-127-auth-token", value, url: base });
  }
  async function click(text, selector = "button,a") {
    const match = "Array.from(document.querySelectorAll(" + JSON.stringify(selector) + ")).find(e => e.textContent.trim() === " + JSON.stringify(text) + " && e.getClientRects().length && !e.disabled)";
    await until(() => evaluate("Boolean(" + match + ")"), "click " + text);
    await evaluate("(() => { const element = " + match + "; element.focus(); element.click(); })()");
  }
  async function escape() {
    await cdp("Input.dispatchKeyEvent", { type: "keyDown", key: "Escape", code: "Escape", windowsVirtualKeyCode: 27 });
    await cdp("Input.dispatchKeyEvent", { type: "keyUp", key: "Escape", code: "Escape", windowsVirtualKeyCode: 27 });
  }
  async function responsive(width, height, mobile) {
    await viewport(width, height, mobile);
    await delay(150);
    assert.ok(await evaluate("document.documentElement.scrollWidth <= window.innerWidth + 1"), "Horizontal overflow at " + width);
    assert.ok(await evaluate("document.querySelectorAll('main h1').length === 1"), "Expected one page title");
  }
  async function hydrated(element) {
    await until(() => evaluate("Object.keys(" + element + " ?? {}).some(key => key.startsWith('__reactProps$'))"),
      "hydration of " + element);
  }

  await viewport(1440, 960, false);
  await login("student");
  await go("/rewards", "Available BU Points");
  console.log("Chromium rendered member Rewards; checking confirmation, claim and navigation.");
  assert.equal(await bodyHas("Eligible completed sale"), true);
  await responsive(1440, 960, false);
  await click("Redeem 200 points");
  await until(() => evaluate("Boolean(document.querySelector('dialog[open]'))"), "redemption confirmation after hydration");
  assert.equal(await evaluate("document.activeElement.textContent"), "Cancel");
  await cdp("Input.dispatchKeyEvent", { type: "keyDown", key: "Tab", code: "Tab", windowsVirtualKeyCode: 9 });
  await cdp("Input.dispatchKeyEvent", { type: "keyUp", key: "Tab", code: "Tab", windowsVirtualKeyCode: 9 });
  assert.equal(await evaluate("document.activeElement.textContent"), "Confirm");
  await escape();
  await until(() => evaluate("!document.querySelector('dialog[open]')"), "escape closes confirmation");
  assert.equal(await evaluate("document.activeElement.textContent"), "Redeem 200 points");
  await click("Redeem 200 points");
  await click("Confirm", "dialog[open] button");
  await see("Coupon added to My Coupons.");
  assert.equal(JSON.parse(await checkedCall("authenticated", readCall, student)).balance, 50);
  assert.equal(JSON.parse(await checkedCall("authenticated", readCall, staff)).wallet.length, 0);
  for (const width of [1280, 1024, 768, 390, 360]) await responsive(width, 844, width < 640);

  await login("staff");
  await go("/rewards", "Insufficient BU Points.");
  assert.equal(await bodyHas("Eligible completed sale"), false);
  assert.equal(await bodyHas("Coupons you redeem or claim will appear here."), true);
  await click("Claim free coupon");
  await click("Confirm", "dialog[open] button");
  await see("Coupon added to My Coupons.");
  const staffRewards = JSON.parse(await checkedCall("authenticated", readCall, staff));
  assert.equal(staffRewards.balance, -20);
  assert.equal(staffRewards.wallet.length, 1);
  await go("/admin/rewards", "Administrator access required");
  await login("unverified");
  await go("/rewards", "Rewards requires a verified campus account");
  await login();
  await go("/rewards", "Sign In");
  await until(() => evaluate("location.pathname === '/login'"), "guest redirects to login");

  await login("admin");
  await go("/admin/rewards", "Coupon campaigns");
  console.log("Chromium rendered admin Rewards; checking presets, campaign edits and corrections.");
  await responsive(1440, 960, false);
  const campaignTitles = "Array.from(document.querySelectorAll('#campaigns ul h3'), item => item.textContent)";
  const financialSummary = "document.querySelector('[aria-label=\"Rewards financial summary\"]').innerText";
  const searchInput = "document.querySelector('#campaigns input[type=search]')";
  await hydrated(searchInput);
  const initialCampaigns = await evaluate(campaignTitles);
  assert.deepEqual([...initialCampaigns].sort(), ["Campus Free", "Campus RM1"]);
  const initialFinancials = await evaluate(financialSummary);
  async function searchCampaigns(query, expected) {
    await evaluate(searchInput + ".focus()");
    await cdp("Input.insertText", { text: query });
    await until(async () => JSON.stringify(await evaluate(campaignTitles)) === JSON.stringify(expected), "campaign search " + query);
    assert.equal(await evaluate(financialSummary), initialFinancials);
    if (expected.length === 0) await see("No campaigns match your search.");
    await evaluate("document.querySelector('[aria-label=\"Clear campaign search\"]').click()");
    await until(async () => JSON.stringify(await evaluate(campaignTitles)) === JSON.stringify(initialCampaigns), "cleared campaign search");
  }
  await searchCampaigns("cAmPuS fReE", ["Campus Free"]);
  await searchCampaigns("free coupon", ["Campus Free"]);
  await searchCampaigns("Points Redemption", ["Campus RM1"]);
  await searchCampaigns("ACTIVE", initialCampaigns);
  await searchCampaigns("rm 1.00 OFF", initialCampaigns);
  await searchCampaigns("no-such-campaign", []);
  await click("View details", "#campaigns button");
  await click("Hide details", "#campaigns button");
  await click("Create campaign");
  await see("Eligible listing types");
  await click("RM3 OFF");
  await until(() => evaluate("document.querySelector('input[name=discount]')?.value === '3.00'"), "pilot preset");
  const mytInput = (days) => new Date(Date.now() + days * 86400000 + 28800000).toISOString().slice(0,16);
  const fields = { budget: "12.00", quantity: "4", per_account: "1", validity: "10", start: mytInput(1),
    end: mytInput(6), reason: "Browser campaign test" };
  await evaluate("Object.entries(" + JSON.stringify(fields) + ").forEach(([key,value]) => { document.querySelector('#campaign-editor [name=' + key + ']').value = value; }); true");
  await click("Create campaign", "#campaign-editor button");
  await click("Confirm", "dialog[open] button");
  await see("Campaign created.");
  await see("Browser campaign test");
  await evaluate("document.querySelector('a[aria-label=\"Edit RM3 OFF\"]').click()");
  await see("Save campaign");
  await evaluate("document.querySelector('#campaign-editor [name=status]').value = 'scheduled'; document.querySelector('#campaign-editor [name=reason]').value = 'Browser schedule test'; true");
  await click("Save campaign", "#campaign-editor button");
  await click("Confirm", "dialog[open] button");
  await see("Campaign changes saved.");
  await see("Browser schedule test");
  const correction = { member: student, delta: "5", reason: "Browser points correction test" };
  await evaluate("Object.entries(" + JSON.stringify(correction) + ").forEach(([key,value]) => { document.querySelector('#points-correction [name=' + key + ']').value = value; }); true");
  await click("Record correction");
  await click("Confirm", "dialog[open] button");
  await see("Points correction recorded.");
  assert.equal(JSON.parse(await checkedCall("authenticated", readCall, student)).balance, 55);
  for (const width of [1280, 1024, 768, 390, 360]) await responsive(width, 844, width < 640);

  await login("staff");
  await sql(testPolicy("false"));
  await go("/rewards", "Coupon issuance is currently paused");
  assert.equal(await evaluate("Array.from(document.querySelectorAll('#coupon-catalogue form button')).every(b => b.disabled)"), true);
  failRead = true;
  await go("/rewards", "Rewards couldn’t load");
  assert.equal(await bodyHas("Available BU Points"), false);
  failRead = false;
  await click("Retry");
  await see("Available BU Points");

  await go("/?demo=1", "Support student businesses on campus.");
  const staffBanner = "document.querySelector('#seller-cta-heading').closest('section')";
  assert.deepEqual(await evaluate("Array.from(" + staffBanner + ".querySelectorAll('a,button'), e => [e.textContent.trim(), e.getAttribute('href')])"),
    [["Explore Marketplace", "/marketplace?demo=1"]]);
  assert.equal(await evaluate("Array.from(document.querySelectorAll('main a')).filter(a => a.textContent.trim() === 'Explore Marketplace').length"), 2);
  await responsive(360, 640, true);
  await login("student");
  await go("/?demo=1", "Turn your extra items into opportunity.");
  await hydrated("document.querySelector('#seller-cta-heading ~ div button')");
  await click("How It Works", "#seller-cta-heading ~ div button");
  await see("Create a listing.");
  await responsive(1440, 960, false);
  await login();
  await go("/", "Beyond the Classroom.");
  await evaluate("document.fonts.ready.then(() => true)");
  assert.match(await evaluate("getComputedStyle(document.querySelector('#landing-title')).fontFamily"), /Geist/i);
  for (const [width, height] of [[1440, 900], [834, 1194], [390, 844], [360, 640]]) {
    await responsive(width, height, width < 640);
    const heroImage = "document.querySelector('section[aria-labelledby=landing-title] picture img')";
    await until(() => evaluate(heroImage + ".complete && " + heroImage + ".currentSrc.includes('hero-cinematic-')"),
      "landing hero image at " + width);
    assert.equal(await evaluate("getComputedStyle(" + heroImage + ").objectFit"), "cover");
    assert.ok(await evaluate("Boolean(document.querySelector('section[aria-labelledby=landing-title] a[href=\"/register\"]') && document.querySelector('section[aria-labelledby=landing-title] a[href=\"#our-story\"]'))"));
    if (process.env.BUYU_R04_CAPTURES) {
      const png = await cdp("Page.captureScreenshot", { format: "png" });
      writeFileSync(join(process.env.BUYU_R04_CAPTURES, "landing-" + width + ".png"), Buffer.from(png.data, "base64"));
    }
  }
  console.log("PASS campaign search, staff/student homepage CTAs and responsive public hero");
  if (process.env.BUYU_R04_CAPTURES) {
    const png = await cdp("Page.captureScreenshot", { format: "png" });
    writeFileSync(join(process.env.BUYU_R04_CAPTURES, "rewards-mobile.png"), Buffer.from(png.data, "base64"));
    await login("admin");
    await viewport(1440, 960, false);
    await go("/admin/rewards", "Coupon campaigns");
    const adminPng = await cdp("Page.captureScreenshot", { format: "png" });
    writeFileSync(join(process.env.BUYU_R04_CAPTURES, "rewards-admin.png"), Buffer.from(adminPng.data, "base64"));
  }
  console.log("PASS Chromium desktop/mobile, keyboard focus, redemption, free claim, admin campaign, empty/error/disabled and role flows");
} catch (error) {
  console.error(nextLog.slice(-6000));
  throw error;
} finally {
  connection?.close();
  for (const child of [browser, next]) {
    if (child.pid) spawnSync("taskkill.exe", ["/PID", String(child.pid), "/T", "/F"], { windowsHide: true, stdio: "ignore" });
  }
  api.closeAllConnections();
  await new Promise((close) => api.close(close));
  rmSync(profile, { recursive: true, force: true, maxRetries: 5, retryDelay: 250 });
}
