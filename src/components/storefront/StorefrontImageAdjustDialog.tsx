"use client";

import { useEffect, useRef, useState } from "react";
import {
  AlertCircle,
  Check,
  Loader2,
  Maximize2,
  Minimize2,
  Move,
  RotateCcw,
  X,
  ZoomIn,
  ZoomOut,
} from "lucide-react";
import {
  computeCropPlacement,
  MAX_CROP_ZOOM,
  MIN_CROP_ZOOM,
  STOREFRONT_IMAGE_PRESETS,
  type StorefrontCropKind,
  type StorefrontCropMode,
} from "@/lib/storefront/image-crop";
import { validateImageFileMeta } from "@/lib/seller/validation";

interface StorefrontImageAdjustDialogProps {
  open: boolean;
  kind: StorefrontCropKind;
  sourceUrl: string | null;
  sourceMimeType: string;
  isReAdjustingSaved?: boolean;
  onCancel: () => void;
  onApply: (result: { file: File; previewUrl: string }) => void;
}

export function StorefrontImageAdjustDialog({
  open,
  kind,
  sourceUrl,
  sourceMimeType,
  isReAdjustingSaved = false,
  onCancel,
  onApply,
}: StorefrontImageAdjustDialogProps) {
  const preset = STOREFRONT_IMAGE_PRESETS[kind];
  const frameRef = useRef<HTMLDivElement | null>(null);
  const imgRef = useRef<HTMLImageElement | null>(null);
  const dragStateRef = useRef<{
    pointerId: number;
    startX: number;
    startY: number;
    originOffsetX: number;
    originOffsetY: number;
  } | null>(null);

  const [mode, setMode] = useState<StorefrontCropMode>("fill");
  const [zoom, setZoom] = useState(1);
  const [offsetX, setOffsetX] = useState(0);
  const [offsetY, setOffsetY] = useState(0);
  const [naturalSize, setNaturalSize] = useState<{ w: number; h: number } | null>(
    null
  );
  const [frameSize, setFrameSize] = useState<{ w: number; h: number }>({
    w: kind === "banner" ? 520 : 280,
    h: kind === "banner" ? 130 : 280,
  });
  const [loadError, setLoadError] = useState<string | null>(null);
  const [exporting, setExporting] = useState(false);

  // Reset adjustments whenever dialog opens with a new source or kind
  useEffect(() => {
    if (!open) return;
    setMode("fill");
    setZoom(1);
    setOffsetX(0);
    setOffsetY(0);
    setNaturalSize(null);
    setLoadError(null);
    setExporting(false);
  }, [open, sourceUrl, kind]);

  // Track responsive crop frame dimensions
  useEffect(() => {
    if (!open || !frameRef.current) return;
    const el = frameRef.current;
    const measure = () => {
      const rect = el.getBoundingClientRect();
      if (rect.width > 0 && rect.height > 0) {
        setFrameSize({ w: rect.width, h: rect.height });
      }
    };
    measure();
    if (typeof ResizeObserver === "undefined") return;
    const ro = new ResizeObserver(measure);
    ro.observe(el);
    return () => ro.disconnect();
  }, [open]);

  // Escape key to close when not exporting
  useEffect(() => {
    if (!open || exporting) return;
    function onKeyDown(e: KeyboardEvent) {
      if (e.key === "Escape") onCancel();
    }
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [open, exporting, onCancel]);

  if (!open || !sourceUrl) return null;

  const placement = naturalSize
    ? computeCropPlacement({
        naturalWidth: naturalSize.w,
        naturalHeight: naturalSize.h,
        frameWidth: frameSize.w,
        frameHeight: frameSize.h,
        mode,
        zoom,
        offsetX,
        offsetY,
      })
    : null;

  function handleReset() {
    setMode("fill");
    setZoom(1);
    setOffsetX(0);
    setOffsetY(0);
  }

  function handleModeChange(next: StorefrontCropMode) {
    setMode(next);
    setZoom(1);
    setOffsetX(0);
    setOffsetY(0);
  }

  function handlePointerDown(e: React.PointerEvent<HTMLDivElement>) {
    if (!placement || exporting) return;
    e.currentTarget.setPointerCapture(e.pointerId);
    dragStateRef.current = {
      pointerId: e.pointerId,
      startX: e.clientX,
      startY: e.clientY,
      originOffsetX: placement.clampedOffsetX,
      originOffsetY: placement.clampedOffsetY,
    };
  }

  function handlePointerMove(e: React.PointerEvent<HTMLDivElement>) {
    const drag = dragStateRef.current;
    if (!drag || drag.pointerId !== e.pointerId || !naturalSize) return;
    const dx = e.clientX - drag.startX;
    const dy = e.clientY - drag.startY;
    const next = computeCropPlacement({
      naturalWidth: naturalSize.w,
      naturalHeight: naturalSize.h,
      frameWidth: frameSize.w,
      frameHeight: frameSize.h,
      mode,
      zoom,
      offsetX: drag.originOffsetX + dx,
      offsetY: drag.originOffsetY + dy,
    });
    setOffsetX(next.clampedOffsetX);
    setOffsetY(next.clampedOffsetY);
  }

  function handlePointerUp(e: React.PointerEvent<HTMLDivElement>) {
    if (dragStateRef.current?.pointerId === e.pointerId) {
      dragStateRef.current = null;
    }
  }

  function handleFrameKeyDown(e: React.KeyboardEvent<HTMLDivElement>) {
    if (!placement || !naturalSize) return;
    const step = e.shiftKey ? 24 : 8;
    let nx = placement.clampedOffsetX;
    let ny = placement.clampedOffsetY;
    let nz = zoom;

    if (e.key === "ArrowLeft") nx -= step;
    else if (e.key === "ArrowRight") nx += step;
    else if (e.key === "ArrowUp") ny -= step;
    else if (e.key === "ArrowDown") ny += step;
    else if (e.key === "+" || e.key === "=") nz = Math.min(MAX_CROP_ZOOM, zoom + 0.15);
    else if (e.key === "-") nz = Math.max(MIN_CROP_ZOOM, zoom - 0.15);
    else return;

    e.preventDefault();
    const next = computeCropPlacement({
      naturalWidth: naturalSize.w,
      naturalHeight: naturalSize.h,
      frameWidth: frameSize.w,
      frameHeight: frameSize.h,
      mode,
      zoom: nz,
      offsetX: nx,
      offsetY: ny,
    });
    setZoom(next.clampedZoom);
    setOffsetX(next.clampedOffsetX);
    setOffsetY(next.clampedOffsetY);
  }

  async function handleApply() {
    const img = imgRef.current;
    if (!img || !naturalSize || !placement || exporting) return;

    setExporting(true);
    setLoadError(null);
    try {
      const canvas = document.createElement("canvas");
      canvas.width = preset.outputWidth;
      canvas.height = preset.outputHeight;
      const ctx = canvas.getContext("2d");
      if (!ctx) throw new Error("Canvas context unavailable.");

      const preserveTransparency =
        kind === "logo" &&
        (sourceMimeType === "image/png" || sourceMimeType === "image/webp");
      const outMime = preserveTransparency
        ? "image/png"
        : sourceMimeType === "image/webp"
          ? "image/webp"
          : "image/jpeg";
      const outExt =
        outMime === "image/png"
          ? "png"
          : outMime === "image/webp"
            ? "webp"
            : "jpg";

      if (!preserveTransparency) {
        ctx.fillStyle = "#F7F7F9";
        ctx.fillRect(0, 0, canvas.width, canvas.height);
      }

      // Map preview offset proportionally onto output canvas dimensions
      const ratioX = canvas.width / frameSize.w;
      const ratioY = canvas.height / frameSize.h;
      const outPlacement = computeCropPlacement({
        naturalWidth: naturalSize.w,
        naturalHeight: naturalSize.h,
        frameWidth: canvas.width,
        frameHeight: canvas.height,
        mode,
        zoom,
        offsetX: placement.clampedOffsetX * ratioX,
        offsetY: placement.clampedOffsetY * ratioY,
      });

      ctx.imageSmoothingEnabled = true;
      ctx.imageSmoothingQuality = "high";
      ctx.drawImage(
        img,
        outPlacement.drawX,
        outPlacement.drawY,
        outPlacement.drawWidth,
        outPlacement.drawHeight
      );

      const blob = await new Promise<Blob | null>((resolve) =>
        canvas.toBlob(resolve, outMime, outMime === "image/png" ? undefined : 0.9)
      );
      if (!blob) {
        throw new Error("Could not process this image. Please try another file.");
      }
      const file = new File(
        [blob],
        `storefront-${kind}-${Date.now()}.${outExt}`,
        { type: outMime }
      );
      const metaCheck = validateImageFileMeta({
        name: file.name,
        type: file.type,
        size: file.size,
      });
      if (!metaCheck.ok) {
        throw new Error(metaCheck.error);
      }
      const previewUrl = URL.createObjectURL(blob);
      onApply({ file, previewUrl });
    } catch (err) {
      setLoadError(
        err instanceof Error
          ? err.message
          : "Could not adjust this image. Try uploading a new JPG, PNG, or WebP file."
      );
    } finally {
      setExporting(false);
    }
  }

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-labelledby="image-adjust-dialog-title"
      className="fixed inset-0 z-50 flex items-center justify-center bg-[#14121A]/60 p-4 backdrop-blur-[2px]"
      onClick={() => {
        if (!exporting) onCancel();
      }}
    >
      <div
        className="anim-popover-in max-h-[92vh] w-full max-w-xl overflow-y-auto rounded-[20px] border border-[#E2E0EB] bg-white p-5 shadow-[0_16px_48px_rgba(20,18,26,0.26)] sm:p-6"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-start justify-between gap-3">
          <div>
            <h2
              id="image-adjust-dialog-title"
              className="text-[18px] font-semibold text-[#14121A]"
            >
              {preset.label}
            </h2>
            <p className="mt-0.5 text-[12.5px] text-[#5B5668]">
              {preset.guidance}
            </p>
          </div>
          <button
            type="button"
            disabled={exporting}
            onClick={onCancel}
            aria-label="Close image adjustment dialog"
            className="rounded-lg p-1.5 text-[#6B6779] hover:bg-[#F0EEF3] hover:text-[#14121A] disabled:opacity-40"
          >
            <X className="h-4 w-4" aria-hidden="true" />
          </button>
        </div>

        {isReAdjustingSaved ? (
          <p className="mt-3 rounded-xl border border-[#E2E0EB] bg-[#FAF9FC] px-3 py-2 text-[12px] text-[#5B5668]">
            You are adjusting your currently saved image. Previously cropped-out
            areas cannot be restored — upload a new image to start from the
            original.
          </p>
        ) : null}

        {/* Interactive Crop Stage */}
        <div className="mt-4 flex flex-col items-center">
          <div
            ref={frameRef}
            tabIndex={0}
            role="application"
            aria-label={`${preset.label} crop area. Use arrow keys to reposition and plus or minus to zoom.`}
            onPointerDown={handlePointerDown}
            onPointerMove={handlePointerMove}
            onPointerUp={handlePointerUp}
            onPointerCancel={handlePointerUp}
            onKeyDown={handleFrameKeyDown}
            className={`relative overflow-hidden border-2 border-[#4E2A84] bg-[#F0EEF3] select-none touch-none focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#4E2A84] ${
              kind === "banner"
                ? "aspect-[4/1] w-full rounded-2xl"
                : kind === "avatar"
                  ? "aspect-square w-64 rounded-full sm:w-72"
                  : kind === "listing"
                    ? "aspect-[1/0.94] w-64 rounded-[18px] sm:w-72"
                    : "aspect-square w-64 rounded-2xl sm:w-72"
            } ${placement ? "cursor-grab active:cursor-grabbing" : ""}`}
          >
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img
              ref={imgRef}
              src={sourceUrl}
              alt="Crop source preview"
              crossOrigin="anonymous"
              draggable={false}
              onLoad={(e) => {
                const el = e.currentTarget;
                if (el.naturalWidth > 0 && el.naturalHeight > 0) {
                  setNaturalSize({ w: el.naturalWidth, h: el.naturalHeight });
                  setLoadError(null);
                } else {
                  setLoadError("Could not read image dimensions.");
                }
              }}
              onError={() =>
                setLoadError(
                  "Could not load this image for adjustment. Please select a valid JPG, PNG, or WebP file."
                )
              }
              style={
                placement
                  ? {
                      position: "absolute",
                      left: `${placement.drawX}px`,
                      top: `${placement.drawY}px`,
                      width: `${placement.drawWidth}px`,
                      height: `${placement.drawHeight}px`,
                      maxWidth: "none",
                    }
                  : { opacity: 0 }
              }
            />

            {/* Subtle rule-of-thirds overlay */}
            <div
              aria-hidden="true"
              className="pointer-events-none absolute inset-0 grid grid-cols-3 grid-rows-3"
            >
              {Array.from({ length: 9 }).map((_, idx) => (
                <div key={idx} className="border border-white/25" />
              ))}
            </div>
          </div>

          <p className="mt-2 inline-flex items-center gap-1.5 text-[11.5px] text-[#6B6779]">
            <Move className="h-3.5 w-3.5" aria-hidden="true" />
            <span>Drag image to reposition · Use arrow keys for fine nudging</span>
          </p>
        </div>

        {/* Controls: Mode (Fill / Fit) + Zoom Slider + Reset */}
        <div className="mt-4 space-y-3 rounded-2xl border border-[#ECEAF2] bg-[#FAF9FC] p-3.5">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div
              role="group"
              aria-label="Image framing mode"
              className="inline-flex rounded-xl border border-[#E2E0EB] bg-white p-0.5"
            >
              <button
                type="button"
                aria-pressed={mode === "fill"}
                onClick={() => handleModeChange("fill")}
                className={`bu-press inline-flex h-8 cursor-pointer items-center gap-1.5 rounded-lg px-3 text-[12.5px] font-semibold transition-colors ${
                  mode === "fill"
                    ? "bg-[#4E2A84] text-white"
                    : "text-[#4A4656] hover:text-[#14121A]"
                }`}
              >
                <Maximize2 className="h-3.5 w-3.5" aria-hidden="true" />
                <span>Fill Frame</span>
              </button>
              <button
                type="button"
                aria-pressed={mode === "fit"}
                onClick={() => handleModeChange("fit")}
                className={`bu-press inline-flex h-8 cursor-pointer items-center gap-1.5 rounded-lg px-3 text-[12.5px] font-semibold transition-colors ${
                  mode === "fit"
                    ? "bg-[#4E2A84] text-white"
                    : "text-[#4A4656] hover:text-[#14121A]"
                }`}
              >
                <Minimize2 className="h-3.5 w-3.5" aria-hidden="true" />
                <span>Fit Image</span>
              </button>
            </div>

            <button
              type="button"
              onClick={handleReset}
              className="bu-press inline-flex h-8 cursor-pointer items-center gap-1.5 rounded-xl border border-[#E2E0EB] bg-white px-3 text-[12.5px] font-semibold text-[#4A4656] hover:border-[#4E2A84]/40 hover:text-[#4E2A84]"
            >
              <RotateCcw className="h-3.5 w-3.5" aria-hidden="true" />
              <span>Reset</span>
            </button>
          </div>

          <div className="flex items-center gap-2.5">
            <button
              type="button"
              aria-label="Zoom out"
              disabled={zoom <= MIN_CROP_ZOOM}
              onClick={() => setZoom((z) => Math.max(MIN_CROP_ZOOM, Number((z - 0.15).toFixed(2))))}
              className="bu-press flex h-8 w-8 shrink-0 cursor-pointer items-center justify-center rounded-lg border border-[#E2E0EB] bg-white text-[#4A4656] hover:border-[#4E2A84]/40 disabled:opacity-40"
            >
              <ZoomOut className="h-4 w-4" aria-hidden="true" />
            </button>

            <input
              type="range"
              aria-label="Zoom level"
              min={MIN_CROP_ZOOM}
              max={MAX_CROP_ZOOM}
              step={0.05}
              value={zoom}
              onChange={(e) => setZoom(Number(e.target.value))}
              className="h-2 flex-1 cursor-pointer accent-[#4E2A84]"
            />

            <button
              type="button"
              aria-label="Zoom in"
              disabled={zoom >= MAX_CROP_ZOOM}
              onClick={() => setZoom((z) => Math.min(MAX_CROP_ZOOM, Number((z + 0.15).toFixed(2))))}
              className="bu-press flex h-8 w-8 shrink-0 cursor-pointer items-center justify-center rounded-lg border border-[#E2E0EB] bg-white text-[#4A4656] hover:border-[#4E2A84]/40 disabled:opacity-40"
            >
              <ZoomIn className="h-4 w-4" aria-hidden="true" />
            </button>

            <span className="tabular-price w-11 text-right text-[12px] font-semibold text-[#4A4656]">
              {Math.round(zoom * 100)}%
            </span>
          </div>
        </div>

        {loadError ? (
          <p
            role="alert"
            className="mt-3 flex items-start gap-2 rounded-xl bg-[#FEF2F2] px-3 py-2.5 text-[12.5px] font-medium text-[#B42318]"
          >
            <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
            <span>{loadError}</span>
          </p>
        ) : null}

        <div className="mt-5 flex items-center justify-end gap-2">
          <button
            type="button"
            disabled={exporting}
            onClick={onCancel}
            className="bu-press h-10 cursor-pointer rounded-xl border border-[#E2E0EB] bg-white px-4 text-[13px] font-semibold text-[#4A4656] hover:bg-[#F7F7F9] disabled:opacity-50"
          >
            Cancel
          </button>
          <button
            type="button"
            disabled={exporting || !naturalSize || Boolean(loadError)}
            onClick={handleApply}
            className="bu-press inline-flex h-10 cursor-pointer items-center gap-1.5 rounded-xl bg-[#4E2A84] px-5 text-[13px] font-semibold text-white hover:bg-[#381C63] disabled:opacity-50"
          >
            {exporting ? (
              <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
            ) : (
              <Check className="h-4 w-4" aria-hidden="true" />
            )}
            <span>{exporting ? "Applying..." : "Apply Changes"}</span>
          </button>
        </div>
      </div>
    </div>
  );
}
