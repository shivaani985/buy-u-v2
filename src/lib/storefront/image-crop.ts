export type StorefrontCropKind = "logo" | "banner" | "avatar" | "listing";
export type StorefrontCropMode = "fill" | "fit";

export interface StorefrontCropPreset {
  kind: StorefrontCropKind;
  label: string;
  aspect: number;
  outputWidth: number;
  outputHeight: number;
  guidance: string;
}

export const STOREFRONT_IMAGE_PRESETS: Record<
  StorefrontCropKind,
  StorefrontCropPreset
> = {
  avatar: {
    kind: "avatar",
    label: "Adjust Profile Photo",
    aspect: 1,
    outputWidth: 320,
    outputHeight: 320,
    guidance: "Drag or use the arrow keys to position your photo.",
  },
  logo: {
    kind: "logo",
    label: "Adjust Storefront Logo",
    aspect: 1,
    outputWidth: 512,
    outputHeight: 512,
    guidance: "1:1 square frame · Drag or use arrow keys to position",
  },
  banner: {
    kind: "banner",
    label: "Adjust Storefront Banner",
    aspect: 4,
    outputWidth: 1600,
    outputHeight: 400,
    guidance: "4:1 wide banner · Drag or use arrow keys to choose focal area",
  },
  listing: {
    kind: "listing",
    label: "Adjust Listing Photo",
    aspect: 1 / 0.94,
    outputWidth: 1000,
    outputHeight: 940,
    guidance: "Marketplace card frame · Drag or use arrow keys to position",
  },
};

export interface CropPlacementInput {
  naturalWidth: number;
  naturalHeight: number;
  frameWidth: number;
  frameHeight: number;
  mode: StorefrontCropMode;
  zoom: number;
  offsetX: number;
  offsetY: number;
}

export interface CropPlacementResult {
  drawWidth: number;
  drawHeight: number;
  drawX: number;
  drawY: number;
  clampedOffsetX: number;
  clampedOffsetY: number;
  maxOffsetX: number;
  maxOffsetY: number;
  clampedZoom: number;
}

export const MIN_CROP_ZOOM = 1;
export const MAX_CROP_ZOOM = 4;

/**
 * Pure geometry calculation shared between interactive preview and offscreen
 * Canvas export so what the seller sees in the crop frame matches the saved output.
 */
export function computeCropPlacement(
  input: CropPlacementInput
): CropPlacementResult {
  const natW = Math.max(1, input.naturalWidth);
  const natH = Math.max(1, input.naturalHeight);
  const frameW = Math.max(1, input.frameWidth);
  const frameH = Math.max(1, input.frameHeight);
  const clampedZoom = Math.min(
    MAX_CROP_ZOOM,
    Math.max(MIN_CROP_ZOOM, Number.isFinite(input.zoom) ? input.zoom : 1)
  );

  const scaleX = frameW / natW;
  const scaleY = frameH / natH;
  const baseScale =
    input.mode === "fill" ? Math.max(scaleX, scaleY) : Math.min(scaleX, scaleY);

  const drawWidth = natW * baseScale * clampedZoom;
  const drawHeight = natH * baseScale * clampedZoom;

  // In fill mode, keep the entire frame covered (no empty gaps).
  // In fit mode, allow panning within the overflow or frame bounds cleanly.
  const maxOffsetX =
    input.mode === "fill"
      ? Math.max(0, (drawWidth - frameW) / 2)
      : Math.max(Math.abs(drawWidth - frameW) / 2, frameW * 0.25);
  const maxOffsetY =
    input.mode === "fill"
      ? Math.max(0, (drawHeight - frameH) / 2)
      : Math.max(Math.abs(drawHeight - frameH) / 2, frameH * 0.25);

  const clampedOffsetX = Math.min(
    maxOffsetX,
    Math.max(-maxOffsetX, Number.isFinite(input.offsetX) ? input.offsetX : 0)
  );
  const clampedOffsetY = Math.min(
    maxOffsetY,
    Math.max(-maxOffsetY, Number.isFinite(input.offsetY) ? input.offsetY : 0)
  );

  const drawX = (frameW - drawWidth) / 2 + clampedOffsetX;
  const drawY = (frameH - drawHeight) / 2 + clampedOffsetY;

  return {
    drawWidth,
    drawHeight,
    drawX,
    drawY,
    clampedOffsetX,
    clampedOffsetY,
    maxOffsetX,
    maxOffsetY,
    clampedZoom,
  };
}
