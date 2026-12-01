import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import {
  computeCropPlacement,
  MAX_CROP_ZOOM,
  MIN_CROP_ZOOM,
  STOREFRONT_IMAGE_PRESETS,
} from "../src/lib/storefront/image-crop.ts";
import { validateImageFileMeta } from "../src/lib/seller/validation.ts";

test("SH09 crop math supports portrait, landscape, and square images in fill and fit modes", () => {
  // Portrait source in 4:1 banner fill mode must cover entire width and allow vertical panning
  const bannerPortrait = computeCropPlacement({
    naturalWidth: 800,
    naturalHeight: 1200,
    frameWidth: 800,
    frameHeight: 200,
    mode: "fill",
    zoom: 1,
    offsetX: 999,
    offsetY: 999,
  });
  assert.equal(bannerPortrait.drawWidth, 800);
  assert.equal(bannerPortrait.drawHeight, 1200);
  assert.equal(bannerPortrait.clampedOffsetX, 0);
  assert.equal(bannerPortrait.clampedOffsetY, 500);
  assert.equal(bannerPortrait.drawY, 0);

  // Landscape source in 1:1 logo fill mode must cover entire height and allow horizontal panning
  const logoLandscape = computeCropPlacement({
    naturalWidth: 1200,
    naturalHeight: 600,
    frameWidth: 300,
    frameHeight: 300,
    mode: "fill",
    zoom: 1,
    offsetX: -999,
    offsetY: 50,
  });
  assert.equal(logoLandscape.drawWidth, 600);
  assert.equal(logoLandscape.drawHeight, 300);
  assert.equal(logoLandscape.clampedOffsetX, -150);
  assert.equal(logoLandscape.clampedOffsetY, 0);

  // Fit mode preserves full image inside frame without distortion
  const bannerFit = computeCropPlacement({
    naturalWidth: 1000,
    naturalHeight: 1000,
    frameWidth: 800,
    frameHeight: 200,
    mode: "fit",
    zoom: 1,
    offsetX: 0,
    offsetY: 0,
  });
  assert.equal(bannerFit.drawWidth, 200);
  assert.equal(bannerFit.drawHeight, 200);
  assert.equal(bannerFit.drawX, 300);

  // Zoom clamping stays strictly within [MIN_CROP_ZOOM, MAX_CROP_ZOOM]
  const zoomed = computeCropPlacement({
    naturalWidth: 500,
    naturalHeight: 500,
    frameWidth: 250,
    frameHeight: 250,
    mode: "fill",
    zoom: 99,
    offsetX: 0,
    offsetY: 0,
  });
  assert.equal(zoomed.clampedZoom, MAX_CROP_ZOOM);
  assert.equal(STOREFRONT_IMAGE_PRESETS.logo.outputWidth, 512);
  assert.equal(STOREFRONT_IMAGE_PRESETS.banner.outputWidth, 1600);
  assert.equal(STOREFRONT_IMAGE_PRESETS.banner.outputHeight, 400);
  assert.equal(MIN_CROP_ZOOM, 1);
});

test("SH09 image validation rejects invalid file types and files > 5 MB", () => {
  assert.equal(
    validateImageFileMeta({ name: "logo.png", type: "image/png", size: 1024 }).ok,
    true
  );
  assert.equal(
    validateImageFileMeta({ name: "doc.pdf", type: "application/pdf", size: 1024 }).ok,
    false
  );
  assert.equal(
    validateImageFileMeta({
      name: "huge.jpg",
      type: "image/jpeg",
      size: 5 * 1024 * 1024 + 1,
    }).ok,
    false
  );
});

test("SH09 storefront privacy, routing, and editor invariants", () => {
  const pubPage = readFileSync("src/app/store/[sellerId]/page.tsx", "utf8");
  assert.doesNotMatch(pubPage, /matric_number|seller_payout_accounts|account_number/);
  assert.match(pubPage, /foodAvailability/);
  assert.match(pubPage, /sanitizePublicReviewRow/);

  const pubClient = readFileSync("src/components/storefront/PublicStorefrontClient.tsx", "utf8");
  assert.match(pubClient, /href=\{`\/listing\/\$\{item\.id\}`\}/);
  assert.doesNotMatch(pubClient, /href=\{`\/services`\}/);
  assert.match(pubClient, /No active free items shared right now\./);

  const editorPage = readFileSync("src/app/seller/storefront/page.tsx", "utf8");
  assert.doesNotMatch(editorPage, /<SellerNav|hero-marketplace-slab/);

  const editorForm = readFileSync("src/components/seller/StorefrontForm.tsx", "utf8");
  assert.match(editorForm, /StorefrontImageAdjustDialog/);
  assert.match(editorForm, /validateImageFileMeta/);
  assert.doesNotMatch(editorForm, /localStorage|sessionStorage/);
});
