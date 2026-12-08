import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";

const read = (file) =>
  readFileSync(new URL(`../${file}`, import.meta.url), "utf8").replaceAll("\r\n", "\n");

test("LP03: More Than a Marketplace and A Glimpse Inside Buy-U use aligned neutral surfaces and purple emphasis", () => {
  const page = read("src/components/landing/LandingPage.tsx");
  const previews = read("src/components/landing/LandingPreviews.tsx");
  const css = read("src/components/landing/landing.module.css");

  assert.match(page, /A space for students, <span className=\{styles\.accent\}>by students\.<\/span>/);
  assert.match(previews, /Great finds are <span className=\{styles\.accent\}>closer than you<\/span> think\./);
  assert.match(page, /<Bone className="h-5 w-20 rounded-full" \/>/);

  assert.match(css, /\.benefits\s*\{[\s\S]*background:\s*#fcfbf8/);
  assert.match(css, /\.discover\s*\{[\s\S]*background:\s*#faf8fd/);
  assert.match(css, /@media \(min-width: 1200px\)[\s\S]*\.discover\s*\{\s*grid-template-columns:\s*minmax\(0,\s*1fr\) minmax\(0,\s*3fr\)/);
  assert.match(css, /@media \(min-width: 1200px\)[\s\S]*\.benefits\s*\{\s*grid-template-columns:\s*minmax\(0,\s*1fr\) minmax\(0,\s*3fr\)/);
});

test("LP03: Campus Handover Only and Transparent Platform Fees preserve exact copy, values, and non-blocking pastel curves", () => {
  const page = read("src/components/landing/LandingPage.tsx");
  const css = read("src/components/landing/landing.module.css");

  assert.match(page, /<h3>Campus handover only\.<\/h3>/);
  assert.match(page, /Collect physical purchases directly on campus\./);
  assert.match(page, /Safe pickup tips/);
  assert.match(page, /Meet in a public, well-lit campus area\./);
  assert.match(page, /Inspect your item before confirming collection\./);
  assert.match(page, /Only share your pickup PIN after receiving your item\./);
  assert.match(page, /No shipping or courier delivery\./);

  assert.match(page, /<h3>Transparent platform fees<\/h3>/);
  assert.match(page, /<dt className=\{styles\.feeLabel\}>Buyers<\/dt>\s*<dd className=\{styles\.feeValue\}>RM1<\/dd>\s*<dd className=\{styles\.feeNote\}>Per FPX checkout<\/dd>/);
  assert.match(page, /<dt className=\{styles\.feeLabel\}>Sellers<\/dt>\s*<dd className=\{styles\.feeValue\}>2%<\/dd>\s*<dd className=\{styles\.feeNote\}>On applicable sales<\/dd>/);
  assert.match(page, /ToyyibPay sandbox for testing\./);

  assert.match(css, /\.handover::before, \.handover::after, \.fees::before, \.fees::after\s*\{\s*content:\s*"";\s*position:\s*absolute;\s*pointer-events:\s*none;\s*z-index:\s*-1;/);
  assert.match(css, /\.handover::before\s*\{[^}]*background:\s*#f3eefb/);
  assert.match(css, /\.handover::after\s*\{[^}]*background:\s*#eaf7f4/);
  assert.match(css, /\.handoverTips\s*\{[^}]*background:\s*#f6f3fc/);
  assert.match(css, /\.feeTileBuyer\s*\{\s*background:\s*#f3eefb/);
  assert.match(css, /\.feeTileSeller\s*\{\s*background:\s*#eef6fb/);
});
