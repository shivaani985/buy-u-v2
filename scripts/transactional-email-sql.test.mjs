import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { test } from "node:test";

const sql = async (file) =>
  (await readFile(new URL(`../docs/sql/${file}`, import.meta.url), "utf8")).replaceAll("\r\n", "\n");

test("standalone migration is atomic and both verifiers embed its exact body", async () => {
  const migration = await sql("transactional-email.sql");
  assert.match(migration, /^BEGIN;\n[\s\S]*\nCOMMIT;\n?$/);
  const body = migration.split("\n").slice(1).join("\n").replace(/\nCOMMIT;\n?$/, "");
  for (const file of ["transactional-email.verify.sql", "transactional-email.hosted.verify.sql"]) {
    const verifier = await sql(file);
    assert.match(verifier, /\nROLLBACK;\s*$/);
    assert.doesNotMatch(verifier, /(?:^|\n)\s*COMMIT\s*;/i);
    const embedded = verifier.match(/-- BEGIN EXACT MIGRATION BODY\n([\s\S]*?)\n-- END EXACT MIGRATION BODY/)?.[1];
    assert.equal(embedded, body, file);
  }
  const rollback = await sql("transactional-email.rollback.sql");
  assert.match(rollback, /BEGIN;[\s\S]*DROP SCHEMA IF EXISTS buyu_email RESTRICT;\nCOMMIT;\s*$/);
  assert.doesNotMatch(rollback, /\bCASCADE\b/);
});
