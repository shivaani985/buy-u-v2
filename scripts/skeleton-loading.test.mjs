import assert from "node:assert/strict";
import { existsSync, readFileSync, readdirSync } from "node:fs";
import { join, relative } from "node:path";
import { test } from "node:test";

const root = "src/app";
const read = (path) => readFileSync(path, "utf8");

test("every asynchronous visual route has a local loading boundary", () => {
  const exceptions = new Set([
    "", // Home selects the hero after authentication, then streams the catalogue.
    "forgot-password", // Form renders immediately and has a submit state.
    "listing/[id]", "requests", "seller/services", // Redirect-only aliases.
  ]);
  const routes = readdirSync(root, { recursive: true, withFileTypes: true })
    .filter((entry) => entry.isFile() && entry.name === "page.tsx")
    .map((entry) => relative(root, entry.parentPath).replaceAll("\\", "/"));
  for (const route of routes) {
    assert.equal(existsSync(join(root, route, "loading.tsx")), !exceptions.has(route), route || "/");
  }
  assert.ok([...exceptions].every((route) => routes.includes(route)));
});

test("homepage heroes render outside catalogue loading boundaries", () => {
  const home = read("src/app/page.tsx");
  const landing = read("src/components/landing/LandingPage.tsx");
  assert.match(home, /<SearchHero[\s\S]*<Suspense fallback=\{<HomeContentLoading/);
  assert.match(landing, /<picture className=\{styles.heroVisual\}>[\s\S]*<Suspense fallback=[\s\S]*<MarketplacePreviews/);
});

test("shared placeholders announce loading and respect reduced motion", () => {
  const skeleton = read("src/components/loading/Skeleton.tsx");
  const styles = read("src/components/loading/skeleton.module.css");
  assert.match(skeleton, /role="status"[\s\S]*role="region" aria-label=\{label\} aria-busy="true"[\s\S]*aria-hidden="true"/);
  assert.match(styles, /@media \(prefers-reduced-motion: no-preference\)\s*\{\s*\.bone\s*\{\s*animation:/);
  for (const file of ["Skeleton", "marketplace", "commerce", "workspace"]) {
    assert.doesNotMatch(read("src/components/loading/" + file + ".tsx"), /<\s*(button|input|select|textarea)\b|use client|setTimeout/);
  }
});
