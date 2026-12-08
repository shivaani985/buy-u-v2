import assert from "node:assert/strict";
import { execFile, spawn } from "node:child_process";
import { readFileSync } from "node:fs";
import { createInterface } from "node:readline";
import { setTimeout as wait } from "node:timers/promises";
import { promisify } from "node:util";

const psql = process.argv[2];
const { PGPORT, PGDATABASE } = process.env;
assert.ok(psql && /^\d+$/.test(PGPORT ?? ""));
assert.equal(process.env.PGHOST, "127.0.0.1");
assert.match(PGDATABASE ?? "", /^rewards_r03_[0-9a-f]{8}$/);
const flags = ["-X", "-w", "-qAt", "-v", "ON_ERROR_STOP=1",
  "-h", "127.0.0.1", "-p", PGPORT, "-U", "postgres", "-d", PGDATABASE];
const run = promisify(execFile);
const env = { ...process.env, PGHOSTADDR: "127.0.0.1", PGSSLMODE: "disable" };
delete env.PGSERVICE;
function query(sql, name = "buyu-r03-test") {
  return run(psql, [...flags, "-c", sql], {
    env: { ...env, PGAPPNAME: name }, timeout: 12000, windowsHide: true,
  }).then(({ stdout }) => ({ value: stdout.trim() }), (error) => ({ error: error.stderr || error.message }));
}

const verifier = readFileSync(new URL("../docs/sql/rewards-r03-coupons.verify.sql", import.meta.url), "utf8");
const fixtures = verifier.split("-- BEGIN FIXTURE HELPERS")[1].split("-- END FIXTURE HELPERS")[0];
assert.equal((await query("SELECT host(inet_server_addr()), current_database();")).value, "127.0.0.1|" + PGDATABASE);
for (const role of ["anon", "authenticated", "service_role"]) {
  assert.match((await query("SET ROLE " + role + "; SELECT * FROM buyu_rewards.reward_user_vouchers;")).error, /permission denied/);
  if (role !== "authenticated") {
    assert.match((await query("SET ROLE " + role + "; SELECT public.issue_reward_coupon(NULL,NULL);")).error, /permission denied/);
    assert.match((await query("SET ROLE " + role + "; SELECT public.admin_reward_coupon_campaigns();")).error, /permission denied/);
    assert.match((await query("SET ROLE " + role + "; SELECT public.adjust_reward_points(NULL,NULL,NULL,NULL);")).error, /permission denied/);
  }
}

const setup = await query(fixtures + `
CREATE VIEW buyu_rewards.initial_points_activation AS SELECT now() - interval '1 day' AS cutoff;
CREATE OR REPLACE FUNCTION buyu_rewards.policy()
RETURNS TABLE (rule_version integer, points_capture boolean, coupon_issuance boolean, discounted_checkout boolean, points_cutoff timestamptz)
LANGUAGE sql STABLE SET search_path = pg_catalog AS $$
  SELECT 1, true, true, false, cutoff FROM buyu_rewards.initial_points_activation;
$$;
CREATE TABLE public.r03_test_members AS SELECT pg_temp.member() AS one, pg_temp.member() AS two, pg_temp.member('admin') AS admin;
DO $$
DECLARE m public.r03_test_members;
BEGIN
  SELECT * INTO STRICT m FROM public.r03_test_members;
  PERFORM pg_temp.actor(m.admin);
  PERFORM public.adjust_reward_points(m.one, 200, gen_random_uuid(), 'Concurrency fixture');
  FOR i IN 1..6 LOOP
    PERFORM public.save_reward_coupon_campaign(NULL, 'Race ' || i, 'Fixture', 100, 500,
      CASE WHEN i <= 2 THEN 200 ELSE 0 END, CASE WHEN i = 4 THEN 1 ELSE 10 END, 1,
      CASE WHEN i = 3 THEN 100 ELSE 1000 END, now()-interval '1 hour',now()+interval '1 day',
      1::smallint, ARRAY['business'],'active','Concurrency setup');
  END LOOP;
END;
$$;
SELECT one,two FROM public.r03_test_members;
SELECT id FROM buyu_rewards.reward_voucher_campaigns ORDER BY name;
`);
assert.ok(setup.value, setup.error);
const [memberList, ...campaigns] = setup.value.split(/\r?\n/);
const [one, two] = memberList.split("|");
assert.equal(campaigns.length, 6);
for (const command of [
  "SELECT * FROM public.admin_reward_coupon_campaigns()",
  "SELECT public.adjust_reward_points(NULL,NULL,NULL,NULL)",
  "SELECT public.save_reward_coupon_campaign(NULL,NULL,NULL,NULL,NULL,NULL,NULL,NULL,NULL,NULL,NULL,NULL,NULL,NULL,NULL)",
]) {
  const denied = await query("SET LOCAL ROLE authenticated; SELECT set_config('request.jwt.claims', " +
    "jsonb_build_object('sub','" + one + "','role','authenticated')::text,true); " + command);
  assert.match(denied.error, /Active administrator required/);
}
const key = (n) => "03000000-0000-0000-0000-" + String(n).padStart(12, "0");
const issue = (member, campaign, request) => `
SET LOCAL ROLE authenticated;
SELECT set_config('request.jwt.claims','{"sub":"${member}","role":"authenticated"}',true);
SELECT public.issue_reward_coupon('${campaign}','${request}');
`;
const held = spawn(psql, flags, { env, windowsHide: true });
let errorOutput = "";
let pending;
held.stderr.on("data", (chunk) => { errorOutput += chunk; });
held.on("error", (error) => pending?.reject(error));
held.on("exit", (code) => pending?.reject(new Error("Held psql exited " + code + " " + errorOutput)));
createInterface({ input: held.stdout }).on("line", (line) => {
  if (!pending) return;
  if (line === "R03_MARKER") pending.resolve(pending.rows);
  else pending.rows.push(line);
});
function onHeld(sql) {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error("Held psql timed out " + errorOutput)), 10000);
    pending = {
      rows: [],
      resolve(rows) { clearTimeout(timer); pending = undefined; resolve(rows); },
      reject(error) { clearTimeout(timer); pending = undefined; reject(error); },
    };
    held.stdin.write(sql + "\n\\echo R03_MARKER\n");
  });
}

async function race(first, second, end, expected) {
  const firstId = (await onHeld("BEGIN;\n" + issue(...first))).at(-1);
  assert.match(firstId, /^[a-f0-9-]{36}$/);
  const contender = query("BEGIN;\n" + issue(...second) + "\nCOMMIT;", "buyu-r03-contender");
  let waiting = false;
  for (let attempt = 0; attempt < 30; attempt++) {
    const state = await query("SELECT EXISTS (SELECT 1 FROM pg_stat_activity WHERE application_name = 'buyu-r03-contender' AND wait_event_type = 'Lock');");
    if (state.value === "t") { waiting = true; break; }
    await wait(50);
  }
  await onHeld(end + ";");
  const result = await contender;
  assert.ok(waiting, "Second PostgreSQL session did not wait for the first");
  const id = result.value?.split(/\r?\n/).at(-1);
  if (expected === "same") assert.equal(id, firstId, result.error);
  else if (expected === "new") {
    assert.match(id ?? "", /^[a-f0-9-]{36}$/, result.error);
    assert.notEqual(id, firstId);
  } else assert.match(result.error, expected);
}

try {
  await race([one,campaigns[0],key(1)],[one,campaigns[1],key(2)],"COMMIT",/Insufficient BU Points/);
  await race([one,campaigns[2],key(3)],[two,campaigns[2],key(4)],"COMMIT",/budget exhausted/);
  await race([one,campaigns[3],key(5)],[two,campaigns[3],key(6)],"COMMIT",/issuance limit reached/);
  await race([one,campaigns[4],key(7)],[one,campaigns[4],key(7)],"COMMIT","same");
  await race([one,campaigns[5],key(8)],[one,campaigns[5],key(8)],"ROLLBACK","new");
  assert.equal((await query("SELECT count(*), count(redemption_ledger_id) FROM buyu_rewards.reward_user_vouchers;")).value, "5|1");
  console.log("R03_CONCURRENCY_PASS: points, budget, quantity, duplicate key, rollback retry and role isolation");
} finally {
  held.stdin.end();
}
