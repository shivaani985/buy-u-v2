import assert from "node:assert/strict";
import { spawn, spawnSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { createInterface } from "node:readline";

const psql = process.argv[2];
const port = process.env.PGPORT;
assert.ok(psql && /^\d+$/.test(port ?? ""), "Pass portable psql and a local PGPORT");
assert.equal(process.env.PGHOST, "127.0.0.1");
assert.equal(process.env.PGDATABASE, "rewards_concurrency");
const env = { ...process.env, PGHOSTADDR: "127.0.0.1", PGSSLMODE: "disable" };
delete env.PGSERVICE;
const flags = ["-X", "-w", "-q", "-A", "-t", "-v", "ON_ERROR_STOP=1",
  "-h", "127.0.0.1", "-p", port, "-U", "postgres", "-d", "rewards_concurrency"];
const verifier = readFileSync(new URL("../docs/sql/rewards-r02b-points.verify.sql", import.meta.url), "utf8");
const fixtureHelpers = verifier.slice(verifier.indexOf("-- Model eventual activation"), verifier.indexOf("DO $earning$"));
assert.ok(fixtureHelpers.includes("pg_temp.points_refund"));
let marker = 0;

function session() {
  const proc = spawn(psql, flags, { env, windowsHide: true });
  let pending;
  let stderr = "";
  proc.stderr.setEncoding("utf8");
  proc.stderr.on("data", (chunk) => { stderr += chunk; });
  proc.on("error", (error) => pending?.fail(error));
  proc.on("exit", (code) => pending?.fail(new Error("psql exited " + code + " " + stderr)));
  createInterface({ input: proc.stdout }).on("line", (line) => {
    if (!pending) return;
    if (line === pending.end) {
      const done = pending;
      pending = undefined;
      done.pass(done.rows);
    } else pending.rows.push(line);
  });
  return {
    query(sql) {
      assert.equal(pending, undefined);
      return new Promise((resolve, reject) => {
        const end = "R02B_END_" + ++marker;
        const timeout = setTimeout(() => {
          proc.kill();
          reject(new Error("Local PostgreSQL session timed out"));
        }, 20_000);
        pending = {
          end, rows: [],
          pass(rows) { clearTimeout(timeout); resolve(rows); },
          fail(error) { clearTimeout(timeout); reject(error); },
        };
        proc.stdin.write(sql + "\n\\echo " + end + "\n");
      });
    },
    close() { proc.stdin.end(); },
  };
}

const a = session();
const b = session();
const one = async (client, sql) => {
  const rows = await client.query(sql);
  assert.equal(rows.length, 1, rows.join("\n"));
  return rows[0];
};
const uuid = (value) => {
  assert.match(value, /^[a-f0-9-]{36}$/);
  return "'" + value + "'::uuid";
};

try {
  for (const client of [a, b]) {
    assert.equal(await one(client, "SELECT host(inet_server_addr()) || '|' || current_database();"), "127.0.0.1|rewards_concurrency");
  }
  for (const role of ["anon", "authenticated", "service_role"]) {
    for (const command of [
      "SELECT * FROM buyu_rewards.reward_point_ledger",
      "SELECT buyu_rewards.reconcile_member_points(NULL::uuid)",
    ]) {
      const result = spawnSync(psql, [...flags, "-c", "SET ROLE " + role + "; " + command], {
        env, encoding: "utf8", windowsHide: true,
      });
      assert.ok(result.status > 0, result.stderr);
      assert.match(result.stderr, /permission denied for schema buyu_rewards/);
    }
  }
  console.log("PASS actual role denial: anon, authenticated, service_role");
  await a.query("BEGIN;\n" + fixtureHelpers + `CREATE TEMP TABLE fixture_state (
  member uuid, peer uuid, administrator uuid, checkout uuid, order_id uuid, position integer
);
DO $setup$
DECLARE
  member uuid := pg_temp.points_member('student', now() - interval '40 days');
  peer uuid := pg_temp.points_member('student', now() - interval '40 days');
  administrator uuid := pg_temp.points_member('staff', now() - interval '40 days', true);
  finished timestamptz := ((now() AT TIME ZONE 'Asia/Kuala_Lumpur')::date - 7 + time '12:00')
    AT TIME ZONE 'Asia/Kuala_Lumpur';
  paid timestamptz := finished - interval '4 days';
  seller_listing uuid := pg_temp.points_listing(member,'service');
  buyer_listing uuid := pg_temp.points_listing(peer,'business');
  checkout uuid;
  order_key uuid;
BEGIN
  FOR i IN 1..6 LOOP
    checkout := pg_temp.points_checkout(member,700,paid);
    order_key := pg_temp.points_order(checkout,member,peer,buyer_listing,700,paid,finished + i * interval '1 minute');
    INSERT INTO fixture_state VALUES (member,peer,administrator,checkout,order_key,i);
  END LOOP;
  FOR i IN 1..11 LOOP
    checkout := pg_temp.points_checkout(peer,700,paid);
    order_key := pg_temp.points_order(checkout,peer,member,seller_listing,700,paid,finished + i * interval '1 minute');
    INSERT INTO fixture_state VALUES (member,peer,administrator,checkout,order_key,10+i);
  END LOOP;
END
$setup$;` + "\nCOMMIT;");
  const fixtures = JSON.parse(await one(a, "SELECT json_agg(to_jsonb(f) ORDER BY position) FROM fixture_state f;"));
  const member = uuid(fixtures[0].member);
  const peer = uuid(fixtures[0].peer);
  const admin = uuid(fixtures[0].administrator);
  const reconcile = (client) => one(client, "SELECT buyu_rewards.reconcile_member_points(" + member + ");");
  const active = " AND NOT EXISTS (SELECT 1 FROM buyu_rewards.reward_point_ledger r WHERE r.reverses_id=l.id)";
  const caps = () => one(b, "SELECT count(*) FILTER (WHERE l.event_type='buyer_earned') || '|' || "
    + "count(*) FILTER (WHERE l.event_type='seller_earned') || '|' || count(*) FILTER (WHERE l.event_type='verification') "
    + "FROM buyu_rewards.reward_point_ledger l WHERE l.member_id=" + member + active + ";");
  const stamp = (source, role) => one(b, "SELECT l.qualified_at::text FROM buyu_rewards.reward_point_ledger l "
    + "WHERE l.event_type='" + role + "' AND l.source_id=" + uuid(source) + active + ";");
  const refund = (row, actor, kind, amount) => a.query("SELECT pg_temp.points_refund(pg_temp.points_dispute("
    + uuid(row.order_id) + "," + actor + ")," + uuid(row.order_id) + "," + admin + ",'" + kind
    + "'," + amount + ",now()-interval '1 day');");

  await a.query("BEGIN ISOLATION LEVEL READ COMMITTED;");
  assert.equal(await reconcile(a), "reconciled");
  assert.equal(await reconcile(b), "busy");
  assert.equal(await caps(), "0|0|0");
  await a.query("ROLLBACK;");
  assert.equal(await reconcile(b), "reconciled");
  assert.equal(await reconcile(a), "reconciled");
  assert.equal(await caps(), "5|10|1");
  assert.equal(await one(b, "SELECT count(*) FROM buyu_rewards.reward_point_ledger WHERE member_id=" + member + ";"), "16");
  console.log("PASS two sessions: same-subject locking, rollback retry, no duplicates and exact 5/10 caps");

  const first = fixtures[0];
  const sellerFirst = fixtures.find((row) => row.position === 11);
  const firstAt = await stamp(first.checkout, "buyer_earned");
  const sellerAt = await stamp(sellerFirst.order_id, "seller_earned");
  const openDispute = await one(a, "SELECT pg_temp.points_dispute(" + uuid(first.order_id) + "," + member + ");");
  assert.equal(await reconcile(b), "reconciled");
  assert.ok(await stamp(fixtures[5].checkout, "buyer_earned"));
  await a.query("SELECT pg_temp.points_refund(" + uuid(openDispute) + "," + uuid(first.order_id) + ","
    + admin + ",'partial_refund',200,now()-interval '1 day');");
  await refund(sellerFirst, peer, "partial_refund", 200);
  assert.equal(await reconcile(b), "reconciled");
  assert.equal(await stamp(first.checkout, "buyer_earned"), firstAt);
  assert.equal(await stamp(sellerFirst.order_id, "seller_earned"), sellerAt);
  assert.equal(await caps(), "5|10|1");
  await refund(fixtures[1], member, "full_refund", 700);
  assert.equal(await reconcile(b), "reconciled");
  assert.ok(await stamp(fixtures[5].checkout, "buyer_earned"));
  assert.equal(await caps(), "5|10|1");
  console.log("PASS late partial refund preserves both award dates; full refund promotes the next capped buyer award");

  await a.query("BEGIN; UPDATE public.profiles SET status='suspended' WHERE id=" + member + ";");
  assert.equal(await reconcile(b), "busy");
  await a.query("COMMIT;");
  assert.equal(await reconcile(b), "ineligible");
  assert.equal(await caps(), "5|10|1");
  await refund(fixtures[2], member, "full_refund", 700);
  assert.equal(await reconcile(b), "ineligible");
  assert.equal(await caps(), "4|10|1");
  await a.query("UPDATE public.profiles SET status='active', university_role='staff' WHERE id=" + member
    + "; UPDATE auth.users SET email='staff-r02b-concurrency@ums.edu.my' WHERE id=" + member + ";");
  await a.query("DO $$ DECLARE first_slot timestamptz := (SELECT protection_expires_at - interval '1 minute' "
    + "FROM public.orders WHERE id=" + uuid(sellerFirst.order_id) + "); BEGIN PERFORM pg_temp.points_order("
    + "pg_temp.points_checkout(" + peer + ",700,first_slot-interval '4 days')," + peer + "," + member
    + ", (SELECT id FROM public.listings WHERE seller_id=" + member + " LIMIT 1),700,first_slot-interval '4 days',first_slot); END $$;");
  assert.equal(await reconcile(b), "reconciled");
  assert.equal(await caps(), "4|10|1");
  console.log("PASS account-state contention, suspended refund reversal and staff role with preserved seller history");
} finally {
  a.close();
  b.close();
}
