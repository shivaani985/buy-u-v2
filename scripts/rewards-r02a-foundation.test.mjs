import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import test from "node:test";

function readSql(suffix) {
  return readFileSync(new URL(`../docs/sql/rewards-r02a-foundation${suffix}.sql`, import.meta.url));
}

function body(file, label) {
  const normalized = file.toString("utf8").replaceAll("\r\n", "\n");
  const match = normalized.match(new RegExp(`^-- BEGIN ${label}\\n([\\s\\S]*?)\\n-- END ${label}$`, "m"));
  assert.ok(match, `missing ${label}`);
  return match[1];
}

const migration = readSql("");
const verifier = readSql(".verify");
const hostedVerifier = readSql(".ddl.verify");
const hostedCleanup = readSql(".ddl.cleanup");
const rollback = readSql(".rollback");
const migrationBody = body(migration, "MIGRATION BODY");
const verifierBody = body(verifier, "MIGRATION BODY");
const rollbackBody = body(rollback, "ROLLBACK BODY");
const hash = (value) => createHash("sha256").update(value).digest("hex");

test("standalone installation and rollback are atomic and the verifier ends in rollback", () => {
  for (const file of [migration, rollback, verifier]) {
    assert.match(file.toString(), /^BEGIN;\r?$/m);
    assert.match(file.toString(), /SET LOCAL lock_timeout/);
  }
  assert.match(migration.toString().trimEnd(), /COMMIT;$/);
  assert.match(rollback.toString().trimEnd(), /COMMIT;$/);
  assert.doesNotMatch(verifier.toString(), /^COMMIT;/m);
  assert.match(verifier.toString().trimEnd(), /ROLLBACK;$/);
});

test("verifier repeats exact migration and both rollback bodies", (context) => {
  assert.equal(verifierBody, migrationBody);
  assert.equal(body(verifier, "ROLLBACK BODY"), rollbackBody);
  assert.equal(body(verifier, "ROLLBACK REFUSAL BODY"), rollbackBody);
  context.diagnostic(`migration file SHA-256 ${hash(migration)}`);
  context.diagnostic(`migration body SHA-256 ${hash(migrationBody)}`);
  context.diagnostic(`verifier body SHA-256 ${hash(verifierBody)}`);
});

test("three RLS tables, private helpers and default-off switches", () => {
  const tables = [...migrationBody.matchAll(/^CREATE TABLE buyu_rewards\.(\w+)/gm)].map((match) => match[1]);
  assert.deepEqual(tables, ["reward_point_ledger", "reward_voucher_campaigns", "reward_user_vouchers"]);
  for (const table of tables) {
    assert.ok(migrationBody.includes(`ALTER TABLE buyu_rewards.${table} ENABLE ROW LEVEL SECURITY;`));
  }
  assert.match(migrationBody, /REVOKE ALL ON ALL TABLES IN SCHEMA buyu_rewards FROM PUBLIC, anon, authenticated, service_role/);
  assert.match(migrationBody, /REVOKE ALL ON ALL FUNCTIONS IN SCHEMA buyu_rewards FROM PUBLIC, anon, authenticated, service_role/);
  for (const flag of ["capture", "issuance", "checkout"]) {
    assert.ok(migrationBody.includes(`${flag}_enabled constant boolean := false`));
  }
  assert.match(migrationBody, /sandbox_verified constant boolean := false/);
  assert.doesNotMatch(migrationBody, /CREATE OR REPLACE|SECURITY DEFINER|CREATE FUNCTION public\.|CREATE VIEW buyu_rewards\./);
});

test("rollback takes locks before checking for activity and drops only its own objects", () => {
  assert.ok(rollbackBody.indexOf("LOCK TABLE") < rollbackBody.indexOf("IF pg_catalog.to_regclass"));
  assert.ok(rollbackBody.indexOf("R02A rollback refused") < rollbackBody.indexOf("DROP TRIGGER"));
  for (const table of ["reward_point_ledger", "reward_user_vouchers", "reward_voucher_campaigns"]) {
    assert.ok(rollbackBody.includes(`EXISTS (SELECT 1 FROM buyu_rewards.${table})`));
  }
  assert.doesNotMatch(rollbackBody, /\bCASCADE\b|\bTRUNCATE\b|^DELETE\b/m);
});

test("hosted verifier embeds the reviewed migration and only adds bounded catalog checks", (context) => {
  const hostedBody = body(hostedVerifier, "MIGRATION BODY");
  assert.equal(hostedBody, migrationBody);
  assert.equal(hash(migration), "b8182e0e78b29da6c0f9e0bdb1f635b955d8f947b670db2a33f6ff4a140f831f");
  assert.equal(hash(hostedBody), "1000bd6f2333cb790542402d470459cbfeead93d1319b1a0be6910a815216137");
  context.diagnostic("hosted verifier body SHA-256 " + hash(hostedBody));

  const sql = hostedVerifier.toString("utf8").replaceAll("\r\n", "\n");
  const wrapper = sql.replace(hostedBody, "").replace(/^--.*$/gm, "");
  assert.match(wrapper, /^\s*BEGIN;/);
  assert.match(wrapper.trimEnd(), /ROLLBACK;$/);
  for (const [setting, seconds] of [
    ["lock_timeout", 1],
    ["statement_timeout", 15],
    ["idle_in_transaction_session_timeout", 10],
    ["transaction_timeout", 30],
  ]) {
    assert.ok(wrapper.includes("SET LOCAL " + setting + " = '" + seconds + "s';"));
  }
  assert.doesNotMatch(wrapper, /^\s*(?:COMMIT|GRANT|INSERT|UPDATE|DELETE|ALTER|DROP|TRUNCATE|CALL)\b/im);

  const types = {
    uuid: "uuid", text: "text", "text[]": "text[]", smallint: "smallint", integer: "integer",
    bigint: "bigint", date: "date", timestamptz: "timestamp with time zone",
  };
  let columnCount = 0;
  for (const [, table, definition] of migrationBody.matchAll(/^CREATE TABLE (buyu_rewards\.\w+) \(\n([\s\S]*?)^\);/gm)) {
    for (const [, name, type, rest] of definition.matchAll(/^ {2}(\w+) (uuid|text\[\]|text|smallint|integer|bigint|date|timestamptz)(?=[ ,])(.*)$/gm)) {
      const required = /NOT NULL|PRIMARY KEY/.test(rest);
      assert.ok(wrapper.includes("('" + table + "', '" + name + "', '" + types[type] + "', " + required + ")"));
      columnCount += 1;
    }
  }
  assert.equal(columnCount, 56);
});

test("hosted cleanup is a separate read-only transaction", () => {
  const sql = hostedCleanup.toString("utf8").replace(/^--.*$/gm, "");
  assert.match(sql, /^\s*BEGIN READ ONLY;/);
  assert.match(sql.trimEnd(), /ROLLBACK;$/);
  assert.doesNotMatch(sql, /^\s*(?:COMMIT|CREATE|ALTER|DROP|GRANT|INSERT|UPDATE|DELETE|TRUNCATE|CALL)\b/im);
  for (const check of ["no_rewards_schema", "no_profile_subject_column", "no_rewards_profile_keys",
    "no_rewards_profile_trigger", "no_verifier_relation_locks"]) {
    assert.match(sql, new RegExp("\\b" + check + "\\b"));
  }
});
