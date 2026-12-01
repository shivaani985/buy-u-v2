"use client";

import { useEffect, useRef, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import {
  AlertCircle,
  CheckCircle2,
  Clock,
  Crop,
  ExternalLink,
  Info,
  Layers,
  Loader2,
  Package,
  Save,
  Store,
  Trash2,
  Upload,
  User,
} from "lucide-react";
import {
  saveStorefrontAction,
  type SellerActionState,
} from "@/app/seller/actions";
import { StorefrontIdentityHeader } from "@/components/storefront/StorefrontIdentityHeader";
import { StorefrontImageAdjustDialog } from "@/components/storefront/StorefrontImageAdjustDialog";
import { formatSenToRm } from "@/lib/format";
import { validateImageFileMeta } from "@/lib/seller/validation";
import type { StorefrontCropKind } from "@/lib/storefront/image-crop";

export interface StorefrontPreviewListing {
  id: string;
  title: string;
  imageUrl: string | null;
  priceSen: number;
  hasPriceRange: boolean;
  isService: boolean;
  availabilityText: string;
}

interface StorefrontFormProps {
  sellerId: string;
  initialShopName: string;
  initialDescription: string;
  initialLogoUrl: string | null;
  initialBannerUrl?: string | null;
  initialBusinessInfo?: string;
  initialIsOpen?: boolean;
  faculty: string | null;
  publishedCount: number;
  previewListings: StorefrontPreviewListing[];
}

export function StorefrontForm({
  sellerId,
  initialShopName,
  initialDescription,
  initialLogoUrl,
  initialBannerUrl = null,
  initialBusinessInfo = "",
  initialIsOpen = true,
  faculty,
  publishedCount,
  previewListings,
}: StorefrontFormProps) {
  const router = useRouter();
  const inFlightRef = useRef(false);
  const logoInputRef = useRef<HTMLInputElement | null>(null);
  const bannerInputRef = useRef<HTMLInputElement | null>(null);
  const createdObjectUrlsRef = useRef<string[]>([]);

  // Text & toggle fields
  const [shopName, setShopName] = useState(initialShopName);
  const [description, setDescription] = useState(initialDescription);
  const [businessInfo, setBusinessInfo] = useState(initialBusinessInfo);
  const [isOpen, setIsOpen] = useState(initialIsOpen);

  // Image previews & staged File outputs (persisted only on Save Storefront)
  const [logoPreviewUrl, setLogoPreviewUrl] = useState<string | null>(
    initialLogoUrl
  );
  const [logoFile, setLogoFile] = useState<File | null>(null);
  const [removeLogo, setRemoveLogo] = useState(false);

  const [bannerPreviewUrl, setBannerPreviewUrl] = useState<string | null>(
    initialBannerUrl
  );
  const [bannerFile, setBannerFile] = useState<File | null>(null);
  const [removeBanner, setRemoveBanner] = useState(false);

  // Image adjustment dialog state
  const [adjustState, setAdjustState] = useState<{
    open: boolean;
    kind: StorefrontCropKind;
    sourceUrl: string | null;
    sourceMimeType: string;
    isReAdjustingSaved: boolean;
    tempSourceObjectUrl: string | null;
  }>({
    open: false,
    kind: "logo",
    sourceUrl: null,
    sourceMimeType: "image/jpeg",
    isReAdjustingSaved: false,
    tempSourceObjectUrl: null,
  });

  const [imageError, setImageError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [feedback, setFeedback] = useState<SellerActionState>({ status: "idle" });

  // Clean up any temporary object URLs on unmount
  useEffect(() => {
    const urls = createdObjectUrlsRef.current;
    return () => {
      for (const u of urls) {
        URL.revokeObjectURL(u);
      }
    };
  }, []);

  const hasUnsavedChanges =
    shopName !== initialShopName ||
    description !== initialDescription ||
    businessInfo !== initialBusinessInfo ||
    isOpen !== initialIsOpen ||
    logoFile !== null ||
    bannerFile !== null ||
    removeLogo ||
    removeBanner;

  const effectiveLogoUrl = removeLogo ? null : logoPreviewUrl;
  const effectiveBannerUrl = removeBanner ? null : bannerPreviewUrl;

  const initials =
    (shopName.trim() || "BU")
      .split(/\s+/)
      .filter(Boolean)
      .map((w) => w[0])
      .join("")
      .slice(0, 2)
      .toUpperCase() || "BU";

  function trackObjectUrl(url: string) {
    createdObjectUrlsRef.current.push(url);
    return url;
  }

  function handleSelectFile(
    kind: StorefrontCropKind,
    e: React.ChangeEvent<HTMLInputElement>
  ) {
    const file = e.target.files?.[0];
    // Reset input value so selecting the same file again re-triggers onChange
    e.target.value = "";
    if (!file) return;

    setImageError(null);
    const check = validateImageFileMeta({
      name: file.name,
      type: file.type,
      size: file.size,
    });
    if (!check.ok) {
      setImageError(check.error);
      return;
    }

    const tempUrl = trackObjectUrl(URL.createObjectURL(file));
    setAdjustState({
      open: true,
      kind,
      sourceUrl: tempUrl,
      sourceMimeType: file.type || "image/jpeg",
      isReAdjustingSaved: false,
      tempSourceObjectUrl: tempUrl,
    });
  }

  function handleReAdjustCurrent(kind: StorefrontCropKind) {
    setImageError(null);
    const url = kind === "logo" ? effectiveLogoUrl : effectiveBannerUrl;
    if (!url) return;
    const isSaved =
      kind === "logo" ? logoFile === null : bannerFile === null;
    const mime =
      kind === "logo"
        ? (logoFile?.type ?? "image/png")
        : (bannerFile?.type ?? "image/jpeg");
    setAdjustState({
      open: true,
      kind,
      sourceUrl: url,
      sourceMimeType: mime,
      isReAdjustingSaved: isSaved,
      tempSourceObjectUrl: null,
    });
  }

  function handleCancelAdjust() {
    if (adjustState.tempSourceObjectUrl) {
      URL.revokeObjectURL(adjustState.tempSourceObjectUrl);
    }
    setAdjustState((prev) => ({
      ...prev,
      open: false,
      sourceUrl: null,
      tempSourceObjectUrl: null,
    }));
  }

  function handleApplyAdjust(result: { file: File; previewUrl: string }) {
    trackObjectUrl(result.previewUrl);
    if (adjustState.tempSourceObjectUrl) {
      URL.revokeObjectURL(adjustState.tempSourceObjectUrl);
    }
    if (adjustState.kind === "logo") {
      setLogoFile(result.file);
      setLogoPreviewUrl(result.previewUrl);
      setRemoveLogo(false);
    } else {
      setBannerFile(result.file);
      setBannerPreviewUrl(result.previewUrl);
      setRemoveBanner(false);
    }
    setAdjustState((prev) => ({
      ...prev,
      open: false,
      sourceUrl: null,
      tempSourceObjectUrl: null,
    }));
  }

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    if (inFlightRef.current || busy) return;

    const trimmedName = shopName.trim();
    if (trimmedName.length < 2 || trimmedName.length > 60) {
      setFeedback({
        status: "error",
        message: "Storefront name must be between 2 and 60 characters.",
      });
      return;
    }

    inFlightRef.current = true;
    setBusy(true);
    setFeedback({ status: "idle" });
    setImageError(null);

    try {
      const fd = new FormData();
      fd.set("shopName", shopName);
      fd.set("description", description);
      fd.set("businessInfo", businessInfo);
      if (isOpen) fd.set("isOpen", "on");
      if (removeLogo) fd.set("removeLogo", "on");
      else if (logoFile) fd.set("logo", logoFile);
      if (removeBanner) fd.set("removeBanner", "on");
      else if (bannerFile) fd.set("banner", bannerFile);

      const res = await saveStorefrontAction({ status: "idle" }, fd);
      setFeedback(res);
      if (res.status === "success") {
        setLogoFile(null);
        setBannerFile(null);
        setRemoveLogo(false);
        setRemoveBanner(false);
        router.refresh();
      }
    } catch {
      setFeedback({
        status: "error",
        message:
          "Network error while saving storefront. Please check your connection and try again.",
      });
    } finally {
      inFlightRef.current = false;
      setBusy(false);
    }
  }

  return (
    <div className="grid grid-cols-1 items-start gap-5 xl:grid-cols-12">
      {/* LEFT COLUMN (~55%): Storefront Editor */}
      <form
        onSubmit={handleSubmit}
        className="space-y-4 xl:col-span-7"
      >
        {feedback.status === "error" && feedback.message ? (
          <div
            role="alert"
            className="flex items-start gap-2 rounded-[16px] border border-[#F9C6C2] bg-[#FEF2F2] px-4 py-3 text-[13px] font-medium text-[#B42318]"
          >
            <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
            <span>{feedback.message}</span>
          </div>
        ) : null}

        {feedback.status === "success" && feedback.message ? (
          <div
            role="status"
            className="flex items-center gap-2 rounded-[16px] border border-[#A6F4C5] bg-[#ECFDF3] px-4 py-3 text-[13px] font-semibold text-[#027A48]"
          >
            <CheckCircle2 className="h-4 w-4 shrink-0" aria-hidden="true" />
            <span>{feedback.message}</span>
          </div>
        ) : null}

        {/* Card 1: Storefront Identity */}
        <section
          aria-labelledby="storefront-identity-heading"
          className="rounded-[20px] border border-[#ECEAF2] bg-white p-5 shadow-[0_2px_8px_rgba(20,18,26,0.04)] sm:p-6"
        >
          <div className="flex items-center gap-2.5">
            <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-[#EDE5F6] text-[#4E2A84]">
              <User className="h-4 w-4" strokeWidth={1.9} aria-hidden="true" />
            </div>
            <div>
              <h2
                id="storefront-identity-heading"
                className="text-[16px] font-semibold text-[#14121A]"
              >
                Storefront Identity
              </h2>
              <p className="text-[12.5px] text-[#5B5668]">
                Your storefront identity appears on your public Buy-U storefront.
              </p>
            </div>
          </div>

          <div className="mt-5 space-y-4 text-[13.5px]">
            {/* Storefront Name (Required) */}
            <div>
              <div className="flex items-center justify-between gap-2">
                <label
                  htmlFor="shopName"
                  className="font-semibold text-[#14121A]"
                >
                  Storefront Name <span className="text-[#B42318]">*</span>
                </label>
                <span className="tabular-price text-[12px] text-[#6B6779]">
                  {shopName.trim().length}/60 characters
                </span>
              </div>
              <input
                id="shopName"
                name="shopName"
                type="text"
                required
                minLength={2}
                maxLength={60}
                disabled={busy}
                value={shopName}
                onChange={(e) => setShopName(e.target.value)}
                placeholder="e.g. Aina's Study Corner"
                className="mt-1.5 h-10 w-full rounded-xl border border-[#E2E0EB] bg-white px-3.5 text-[14px] text-[#14121A] placeholder:text-[#8A8599] focus:border-[#4E2A84] focus:outline-none disabled:bg-[#F7F7F9]"
              />
            </div>

            {/* Storefront Bio / Description (Optional) */}
            <div>
              <div className="flex items-center justify-between gap-2">
                <label
                  htmlFor="description"
                  className="font-semibold text-[#14121A]"
                >
                  Storefront Bio / Description{" "}
                  <span className="text-[12px] font-normal text-[#6B6779]">
                    (optional)
                  </span>
                </label>
                <span className="tabular-price text-[12px] text-[#6B6779]">
                  {description.trim().length}/500 characters
                </span>
              </div>
              <textarea
                id="description"
                name="description"
                rows={4}
                maxLength={500}
                disabled={busy}
                value={description}
                onChange={(e) => setDescription(e.target.value)}
                placeholder="Tell UMS buyers what you offer, preferred campus meetup spots, and response hours."
                className="mt-1.5 w-full rounded-xl border border-[#E2E0EB] bg-white px-3.5 py-2.5 text-[14px] leading-relaxed text-[#14121A] placeholder:text-[#8A8599] focus:border-[#4E2A84] focus:outline-none disabled:bg-[#F7F7F9]"
              />
            </div>

            {/* Campus Pickup Hours & Business Info (Optional) */}
            <div>
              <div className="flex items-center justify-between gap-2">
                <label
                  htmlFor="businessInfo"
                  className="font-semibold text-[#14121A]"
                >
                  Campus Pickup Hours &amp; Business Info{" "}
                  <span className="text-[12px] font-normal text-[#6B6779]">
                    (optional)
                  </span>
                </label>
                <span className="tabular-price text-[12px] text-[#6B6779]">
                  {businessInfo.trim().length}/400 characters
                </span>
              </div>
              <textarea
                id="businessInfo"
                name="businessInfo"
                rows={2}
                maxLength={400}
                disabled={busy}
                value={businessInfo}
                onChange={(e) => setBusinessInfo(e.target.value)}
                placeholder="e.g. Mon–Fri, 9:00 AM – 6:00 PM · Pickup at Cafe UMSKAL or Kolej Kediaman Alpha"
                className="mt-1.5 w-full rounded-xl border border-[#E2E0EB] bg-white px-3.5 py-2.5 text-[14px] text-[#14121A] placeholder:text-[#8A8599] focus:border-[#4E2A84] focus:outline-none disabled:bg-[#F7F7F9]"
              />
            </div>
          </div>
        </section>

        {/* Card 2: Brand Appearance (Logo & Banner with Manual Adjustment) */}
        <section
          aria-labelledby="brand-appearance-heading"
          className="rounded-[20px] border border-[#ECEAF2] bg-white p-5 shadow-[0_2px_8px_rgba(20,18,26,0.04)] sm:p-6"
        >
          <div className="flex items-center gap-2.5">
            <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-[#EDE5F6] text-[#4E2A84]">
              <Layers className="h-4 w-4" strokeWidth={1.9} aria-hidden="true" />
            </div>
            <div>
              <h2
                id="brand-appearance-heading"
                className="text-[16px] font-semibold text-[#14121A]"
              >
                Brand Appearance
              </h2>
              <p className="text-[12.5px] text-[#5B5668]">
                Customize your storefront logo and banner. Adjust framing before
                saving.
              </p>
            </div>
          </div>

          {imageError ? (
            <p
              role="alert"
              className="mt-4 flex items-start gap-2 rounded-xl bg-[#FEF2F2] px-3 py-2.5 text-[12.5px] font-medium text-[#B42318]"
            >
              <AlertCircle
                className="mt-0.5 h-4 w-4 shrink-0"
                aria-hidden="true"
              />
              <span>{imageError}</span>
            </p>
          ) : null}

          <div className="mt-5 grid grid-cols-1 gap-4 sm:grid-cols-2">
            {/* Storefront Logo */}
            <div className="rounded-2xl border border-[#ECEAF2] bg-[#FAF9FC] p-4">
              <p className="text-[13.5px] font-semibold text-[#14121A]">
                Storefront Logo
              </p>
              <p className="mt-0.5 text-[11.5px] text-[#6B6779]">
                JPG, PNG, or WebP (max 5 MB) · 1:1 square frame
              </p>

              <div className="mt-3 flex items-center gap-3">
                {effectiveLogoUrl ? (
                  <div className="h-16 w-16 shrink-0 overflow-hidden rounded-2xl border border-[#E2E0EB] bg-white">
                    {/* eslint-disable-next-line @next/next/no-img-element */}
                    <img
                      src={effectiveLogoUrl}
                      alt="Storefront logo preview"
                      className="h-full w-full object-cover"
                    />
                  </div>
                ) : (
                  <span
                    aria-hidden="true"
                    className="flex h-16 w-16 shrink-0 items-center justify-center rounded-2xl bg-[#4E2A84] text-[18px] font-bold text-white"
                  >
                    {initials}
                  </span>
                )}

                <div className="flex flex-wrap gap-1.5">
                  <input
                    ref={logoInputRef}
                    type="file"
                    accept="image/jpeg,image/png,image/webp"
                    onChange={(e) => handleSelectFile("logo", e)}
                    className="sr-only"
                    aria-label="Upload storefront logo"
                  />
                  <button
                    type="button"
                    disabled={busy}
                    onClick={() => logoInputRef.current?.click()}
                    className="bu-press inline-flex h-8 cursor-pointer items-center gap-1.5 rounded-xl border border-[#E2E0EB] bg-white px-3 text-[12px] font-semibold text-[#4E2A84] hover:border-[#4E2A84]/50 disabled:opacity-50"
                  >
                    <Upload className="h-3.5 w-3.5" aria-hidden="true" />
                    <span>{effectiveLogoUrl ? "Change Logo" : "Upload Logo"}</span>
                  </button>

                  {effectiveLogoUrl ? (
                    <>
                      <button
                        type="button"
                        disabled={busy}
                        onClick={() => handleReAdjustCurrent("logo")}
                        className="bu-press inline-flex h-8 cursor-pointer items-center gap-1 rounded-xl border border-[#E2E0EB] bg-white px-2.5 text-[12px] font-medium text-[#4A4656] hover:border-[#4E2A84]/40 hover:text-[#14121A] disabled:opacity-50"
                      >
                        <Crop className="h-3.5 w-3.5" aria-hidden="true" />
                        <span>Adjust</span>
                      </button>
                      <button
                        type="button"
                        disabled={busy}
                        onClick={() => {
                          setLogoFile(null);
                          setRemoveLogo(true);
                        }}
                        aria-label="Remove storefront logo"
                        className="bu-press inline-flex h-8 w-8 cursor-pointer items-center justify-center rounded-xl border border-[#F9C6C2] bg-white text-[#B42318] hover:bg-[#FEF2F2] disabled:opacity-50"
                      >
                        <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
                      </button>
                    </>
                  ) : null}
                </div>
              </div>
            </div>

            {/* Storefront Banner */}
            <div className="rounded-2xl border border-[#ECEAF2] bg-[#FAF9FC] p-4">
              <p className="text-[13.5px] font-semibold text-[#14121A]">
                Storefront Banner
              </p>
              <p className="mt-0.5 text-[11.5px] text-[#6B6779]">
                JPG, PNG, or WebP (max 5 MB) · 4:1 landscape frame
              </p>

              <div className="mt-3 space-y-2.5">
                {effectiveBannerUrl ? (
                  <div className="aspect-[4/1] w-full overflow-hidden rounded-xl border border-[#E2E0EB] bg-white">
                    {/* eslint-disable-next-line @next/next/no-img-element */}
                    <img
                      src={effectiveBannerUrl}
                      alt="Storefront banner preview"
                      className="h-full w-full object-cover"
                    />
                  </div>
                ) : (
                  <div className="flex aspect-[4/1] w-full items-center justify-center rounded-xl border border-dashed border-[#D5D1E3] bg-white text-[12px] text-[#7A7589]">
                    No banner uploaded
                  </div>
                )}

                <div className="flex flex-wrap gap-1.5">
                  <input
                    ref={bannerInputRef}
                    type="file"
                    accept="image/jpeg,image/png,image/webp"
                    onChange={(e) => handleSelectFile("banner", e)}
                    className="sr-only"
                    aria-label="Upload storefront banner"
                  />
                  <button
                    type="button"
                    disabled={busy}
                    onClick={() => bannerInputRef.current?.click()}
                    className="bu-press inline-flex h-8 cursor-pointer items-center gap-1.5 rounded-xl border border-[#E2E0EB] bg-white px-3 text-[12px] font-semibold text-[#4E2A84] hover:border-[#4E2A84]/50 disabled:opacity-50"
                  >
                    <Upload className="h-3.5 w-3.5" aria-hidden="true" />
                    <span>
                      {effectiveBannerUrl ? "Change Banner" : "Upload Banner"}
                    </span>
                  </button>

                  {effectiveBannerUrl ? (
                    <>
                      <button
                        type="button"
                        disabled={busy}
                        onClick={() => handleReAdjustCurrent("banner")}
                        className="bu-press inline-flex h-8 cursor-pointer items-center gap-1 rounded-xl border border-[#E2E0EB] bg-white px-2.5 text-[12px] font-medium text-[#4A4656] hover:border-[#4E2A84]/40 hover:text-[#14121A] disabled:opacity-50"
                      >
                        <Crop className="h-3.5 w-3.5" aria-hidden="true" />
                        <span>Adjust</span>
                      </button>
                      <button
                        type="button"
                        disabled={busy}
                        onClick={() => {
                          setBannerFile(null);
                          setRemoveBanner(true);
                        }}
                        aria-label="Remove storefront banner"
                        className="bu-press inline-flex h-8 w-8 cursor-pointer items-center justify-center rounded-xl border border-[#F9C6C2] bg-white text-[#B42318] hover:bg-[#FEF2F2] disabled:opacity-50"
                      >
                        <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
                      </button>
                    </>
                  ) : null}
                </div>
              </div>
            </div>
          </div>
        </section>

        {/* Card 3: Availability + Save Storefront */}
        <section
          aria-labelledby="availability-heading"
          className="rounded-[20px] border border-[#ECEAF2] bg-white p-5 shadow-[0_2px_8px_rgba(20,18,26,0.04)] sm:p-6"
        >
          <div className="flex items-center gap-2.5">
            <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-[#EDE5F6] text-[#4E2A84]">
              <Clock className="h-4 w-4" strokeWidth={1.9} aria-hidden="true" />
            </div>
            <div>
              <h2
                id="availability-heading"
                className="text-[16px] font-semibold text-[#14121A]"
              >
                Availability
              </h2>
              <p className="text-[12.5px] text-[#5B5668]">
                Indicate whether your storefront is currently open on your
                public profile.
              </p>
            </div>
          </div>

          <div className="mt-4 flex items-center justify-between gap-4 rounded-2xl border border-[#ECEAF2] bg-[#FAF9FC] px-4 py-3.5">
            <div className="min-w-0">
              <p className="text-[13.5px] font-semibold text-[#14121A]">
                Storefront Open for Campus Orders &amp; Inquiries
              </p>
              <p className="mt-0.5 text-[12px] text-[#5B5668]">
                {isOpen
                  ? "Displays an Open status badge on your public storefront."
                  : "Displays a Closed status badge on your public storefront (existing listings and orders remain unchanged)."}
              </p>
            </div>

            <button
              type="button"
              role="switch"
              aria-checked={isOpen}
              aria-label="Storefront Open for Campus Orders and Inquiries"
              disabled={busy}
              onClick={() => setIsOpen((prev) => !prev)}
              className={`relative inline-flex h-6 w-11 shrink-0 cursor-pointer items-center rounded-full transition-colors duration-150 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#4E2A84] disabled:opacity-50 ${
                isOpen ? "bg-[#4E2A84]" : "bg-[#D5D1E3]"
              }`}
            >
              <span
                aria-hidden="true"
                className={`inline-block h-5 w-5 transform rounded-full bg-white shadow-sm transition-transform duration-150 ${
                  isOpen ? "translate-x-5" : "translate-x-0.5"
                }`}
              />
            </button>
          </div>

          <div className="mt-5 flex flex-wrap items-center justify-between gap-3">
            <span className="text-[12px] font-medium text-[#6B6779]">
              {hasUnsavedChanges
                ? "You have unsaved changes."
                : "All storefront details are saved."}
            </span>

            <button
              type="submit"
              disabled={busy}
              className="bu-press inline-flex h-11 w-full cursor-pointer items-center justify-center gap-2 rounded-xl bg-[#4E2A84] px-6 text-[14px] font-semibold text-white shadow-[0_4px_14px_rgba(78,42,132,0.22)] transition-colors hover:bg-[#381C63] disabled:cursor-not-allowed disabled:opacity-50 sm:w-auto"
            >
              {busy ? (
                <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
              ) : (
                <Save className="h-4 w-4" aria-hidden="true" />
              )}
              <span>{busy ? "Saving Storefront..." : "Save Storefront"}</span>
            </button>
          </div>
        </section>
      </form>

      {/* RIGHT COLUMN (~45%): Live Public Storefront Preview */}
      <aside
        aria-labelledby="storefront-preview-heading"
        className="space-y-4 xl:col-span-5"
      >
        <div className="rounded-[20px] border border-[#ECEAF2] bg-white p-5 shadow-[0_2px_8px_rgba(20,18,26,0.04)]">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2.5">
              <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-[#EDE5F6] text-[#4E2A84]">
                <Store className="h-4 w-4" strokeWidth={1.9} aria-hidden="true" />
              </div>
              <div>
                <h2
                  id="storefront-preview-heading"
                  className="text-[16px] font-semibold text-[#14121A]"
                >
                  Public Storefront Preview
                </h2>
                <p className="text-[12px] text-[#5B5668]">
                  Live preview of unsaved edits — buyers see saved details only.
                </p>
              </div>
            </div>

            {sellerId ? (
              <Link
                href={`/store/${sellerId}`}
                className="inline-flex items-center gap-1 text-[12.5px] font-semibold text-[#4E2A84] hover:underline"
              >
                <span>View Storefront</span>
                <ExternalLink className="h-3.5 w-3.5" aria-hidden="true" />
              </Link>
            ) : null}
          </div>

          <div className="mt-4">
            <StorefrontIdentityHeader
              variant="preview"
              shopName={shopName}
              description={description}
              businessInfo={businessInfo}
              logoUrl={effectiveLogoUrl}
              bannerUrl={effectiveBannerUrl}
              isVerifiedStudent
              faculty={faculty}
              isOpen={isOpen}
            />
          </div>

          {/* Published listing count + Campus */}
          <div className="mt-3.5 flex items-center justify-between rounded-xl border border-[#ECEAF2] bg-[#FAF9FC] px-3.5 py-2.5 text-[12.5px] text-[#5B5668]">
            <span className="tabular-price inline-flex items-center gap-1.5 font-semibold text-[#14121A]">
              <Store className="h-3.5 w-3.5 text-[#4E2A84]" aria-hidden="true" />
              <span>
                {publishedCount}{" "}
                {publishedCount === 1
                  ? "published listing"
                  : "published listings"}
              </span>
            </span>
            <span>UMSKAL Campus</span>
          </div>

          {/* Representative Listings (Preview) */}
          <div className="mt-4">
            <div className="flex items-center justify-between gap-2">
              <h3 className="text-[13.5px] font-semibold text-[#14121A]">
                Listings (Preview)
              </h3>
              {sellerId && publishedCount > 0 ? (
                <Link
                  href={`/store/${sellerId}`}
                  className="text-[12px] font-semibold text-[#4E2A84] hover:underline"
                >
                  View all {publishedCount} &rarr;
                </Link>
              ) : null}
            </div>

            {previewListings.length === 0 ? (
              <div className="mt-2.5 rounded-2xl border border-dashed border-[#D5D1E3] bg-[#FAF9FC] px-4 py-6 text-center text-[12.5px] text-[#6B6779]">
                No published listings yet. Published items will appear here.
              </div>
            ) : (
              <div className="mt-2.5 grid grid-cols-1 gap-2.5 sm:grid-cols-3">
                {previewListings.map((item) => (
                  <div
                    key={item.id}
                    className="overflow-hidden rounded-2xl border border-[#ECEAF2] bg-[#FAF9FC] p-2"
                  >
                    <div className="flex aspect-square w-full items-center justify-center overflow-hidden rounded-xl bg-white text-[#8A8599]">
                      {item.imageUrl ? (
                        // eslint-disable-next-line @next/next/no-img-element
                        <img
                          src={item.imageUrl}
                          alt={item.title}
                          loading="lazy"
                          className="h-full w-full object-cover"
                        />
                      ) : (
                        <Package className="h-5 w-5" aria-hidden="true" />
                      )}
                    </div>
                    <p
                      className="mt-2 truncate text-[12.5px] font-semibold text-[#14121A]"
                      title={item.title}
                    >
                      {item.title}
                    </p>
                    <p className="tabular-price mt-0.5 text-[12.5px] font-bold text-[#4E2A84]">
                      {item.hasPriceRange ? "From " : ""}
                      {formatSenToRm(item.priceSen)}
                    </p>
                    <p className="mt-0.5 truncate text-[11px] text-[#6B6779]">
                      {item.availabilityText}
                    </p>
                  </div>
                ))}
              </div>
            )}
          </div>

          {/* Concise Privacy Guidance */}
          <div className="mt-4 flex items-start gap-2 rounded-xl border border-[#ECEAF2] bg-[#FAF9FC] p-3 text-[12px] leading-relaxed text-[#5B5668]">
            <Info
              className="mt-0.5 h-4 w-4 shrink-0 text-[#4E2A84]"
              aria-hidden="true"
            />
            <span>
              Private student email, matric number, phone number, and payout
              bank details are not automatically shown on your public
              storefront. Avoid entering private contact details into your
              public bio or images.
            </span>
          </div>
        </div>
      </aside>

      {/* Reusable Manual Image Adjustment Dialog (Logo 1:1 & Banner 4:1) */}
      <StorefrontImageAdjustDialog
        open={adjustState.open}
        kind={adjustState.kind}
        sourceUrl={adjustState.sourceUrl}
        sourceMimeType={adjustState.sourceMimeType}
        isReAdjustingSaved={adjustState.isReAdjustingSaved}
        onCancel={handleCancelAdjust}
        onApply={handleApplyAdjust}
      />
    </div>
  );
}
