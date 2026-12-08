import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import ts from "typescript";

const path = new URL("../src/lib/catalog.ts", import.meta.url);
const source = ts.createSourceFile("catalog.ts", readFileSync(path, "utf8"), ts.ScriptTarget.Latest, true);
const declarations = source.statements.filter(
  (node) => ts.isFunctionDeclaration(node) && ["normalizeListingCondition", "filterListings"].includes(node.name?.text)
);
const code = ts.transpileModule(declarations.map((node) => node.getText(source)).join("\n"), {
  compilerOptions: { module: ts.ModuleKind.CommonJS }
}).outputText;
const exports = {};
new Function("exports", code)(exports);

const listings = [
  { id: "hosted-new", condition: "New/Unused", createdAt: "2026-01-01" },
  { id: "legacy-new", condition: " NEW ", createdAt: "2026-01-01" },
  { id: "like-new", condition: "Like New", createdAt: "2026-01-01" },
  { id: "good", condition: "Good", createdAt: "2026-01-01" },
  { id: "unclassified", condition: null, createdAt: "2026-01-01" }
];

for (const [condition, expected] of [
  ["new", ["hosted-new", "legacy-new"]],
  [" NEW/UNUSED ", ["hosted-new", "legacy-new"]],
  [" Like New ", ["like-new"]],
  ["good", ["good"]],
  ["", listings.map((row) => row.id)],
]) {
  test("marketplace condition " + JSON.stringify(condition), () => {
    assert.deepEqual(exports.filterListings(listings, { condition }).map((row) => row.id), expected);
  });
}
