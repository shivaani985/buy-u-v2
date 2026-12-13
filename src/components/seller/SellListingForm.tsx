"use client";

import { useEffect, useRef, useState } from "react";
import Link from "next/link";
import { AiListingDescriptionAssistant } from "@/components/ai/AiListingDescriptionAssistant";
import {
  AlertTriangle,
  ArrowLeft,
  ArrowRight,
  Briefcase,
  CheckCircle2,
  Crop,
  FileText,
  GripVertical,
  ImagePlus,
  Send,
  Star,
  Tag,
  Trash2,
  Utensils,
  Wrench,
  X,
} from "lucide-react";
import { createListingAction } from "@/app/seller/actions";
import { FoodAvailabilityFields } from "@/components/seller/FoodAvailabilityFields";
import { ListingCardPreview } from "@/components/seller/ListingCardPreview";
import { useListingSubmission } from "@/components/seller/useListingSubmission";
import { VariationsInventoryManager } from "@/components/seller/VariationsInventoryManager";
import { StorefrontImageAdjustDialog } from "@/components/storefront/StorefrontImageAdjustDialog";
import type { CollectionAreaOption } from "@/lib/seller/data";
import type { VariantDraftInput } from "@/lib/seller/listing-edit";
import {
  MAX_LISTING_PHOTOS,
  parseRmToSen,
  validateImageFileMeta,
  type SellListingKind,
} from "@/lib/seller/validation";
import type {
  SharedListingPhotoRef,
  VariationGroupConfig,
} from "@/lib/seller/variations";
import type { Category } from "@/types/marketplace";

interface SellListingFormProps {
  categories: Category[];
  collectionAreas: CollectionAreaOption[];
  storefrontName: string | null;
  sellerDisplayName?: string;
  initialListingType?: SellListingKind;
}

interface PendingPhotoItem {
  id: string;
  file: File;
  previewUrl: string;
}

const LISTING_TYPES: Array<{
  id: SellListingKind;
  label: string;
  desc: string;
  icon: typeof Tag;
}> = [
  {
    id: "preloved",
    label: "Pre-Loved Item",
    desc: "Used books, gadgets, room items",
    icon: Tag,
  },
  {
    id: "business",
    label: "Student Business",
    desc: "Merch, crafts, curated stock",
    icon: Briefcase,
  },
  {
    id: "food",
    label: "Campus Food",
    desc: "Snacks, desserts, drinks",
    icon: Utensils,
  },
  {
    id: "service",
    label: "Student Service",
    desc: "Tutoring, design, printing",
    icon: Wrench,
  },
];

const CONDITIONS = ["New/Unused", "Like New", "Good", "Fair"];

const INPUT_CLASS =
  "mt-1.5 h-11 w-full rounded-xl border border-[#E2E0EB] bg-[#FAF9FC] px-3.5 text-sm text-[#14121A] placeholder:text-[#767185] transition-colors focus:border-[#4E2A84] focus:bg-white focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#4E2A84]";

const CARD_CLASS =
  "rounded-[20px] border border-[#E2E0EB] bg-white p-5 shadow-[0_2px_10px_rgba(20,18,26,0.04)] sm:p-6";

// UI: CREATE LISTING FORM — Listing details, title validation, photo upload, variations, and Publish button (/sell)
export function SellListingForm({
  categories,
  collectionAreas,
  storefrontName,
  sellerDisplayName = "UMS Student",
  initialListingType = "preloved",
}: SellListingFormProps) {
  const { state, pending, submit, resetSubmission } = useListingSubmission(
    createListingAction,
    true
  );
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const [dragPhotoIdx, setDragPhotoIdx] = useState<number | null>(null);
  const [dragOverIdx, setDragOverIdx] = useState<number | null>(null);

  // Persistent controlled fields so switching listing type never resets user input
  const [listingType, setListingType] =
    useState<SellListingKind>(initialListingType);
  const [title, setTitle] = useState("");
  const [description, setDescription] = useState("");
  const [categoryId, setCategoryId] = useState("");
  const [priceRm, setPriceRm] = useState("");
  const [quantity, setQuantity] = useState("1");
  const [collectionAreaId, setCollectionAreaId] = useState(
    collectionAreas[0]?.id ?? ""
  );
  const [condition, setCondition] = useState("Like New");
  const [allowOffers, setAllowOffers] = useState(false);
  const [rulesAcknowledged, setRulesAcknowledged] = useState(false);
  const [foodFormVersion, setFoodFormVersion] = useState(0);
  const [foodMode, setFoodMode] = useState<"ready" | "pre_order">("ready");

  // Photo state + Storefront-style Canvas photo adjuster
  const [photos, setPhotos] = useState<PendingPhotoItem[]>([]);
  const [photoError, setPhotoError] = useState<string | null>(null);
  const [pendingPhotoRemovalIdx, setPendingPhotoRemovalIdx] = useState<
    number | null
  >(null);
  const [adjustingPhotoIdx, setAdjustingPhotoIdx] = useState<number | null>(
    null
  );

  // Variant state (supported on Student Business & Campus Food)
  const [hasVariants, setHasVariants] = useState(false);
  const [variationGroups, setVariationGroups] = useState<
    VariationGroupConfig[]
  >([{ name: "", options: [] }]);
  const [photoGroupName, setPhotoGroupName] = useState<string | null>(null);
  const [optionPhotoMap, setOptionPhotoMap] = useState<
    Record<string, string | null>
  >({});
  const [variants, setVariants] = useState<VariantDraftInput[]>([]);

  // Success popup dismissal
  const [dismissedSuccessId, setDismissedSuccessId] = useState<string | null>(
    null
  );

  const isService = listingType === "service";
  const isFood = listingType === "food";
  const supportsVariants = listingType === "business" || listingType === "food";
  const supportsBargaining =
    listingType === "preloved" || listingType === "business";

  // Filter categories by listing type
  const filteredCategories = categories.filter((c) => {
    if (isService) return c.kind === "service";
    if (isFood) {
      return (
        c.kind !== "service" &&
        (c.id === "food" || /food|snack|drink|beverage|meal/i.test(c.name))
      );
    }
    return c.kind !== "service";
  });
  const fallbackCategories = isService
    ? categories
    : categories.filter((c) => c.kind !== "service");
  const selectableCategories =
    filteredCategories.length > 0
      ? filteredCategories
      : fallbackCategories.length > 0
        ? fallbackCategories
        : categories;

  const effectiveCategoryId = selectableCategories.some(
    (c) => c.id === categoryId
  )
    ? categoryId
    : (selectableCategories[0]?.id ?? "");

  const parsedPrice = priceRm.trim() ? parseRmToSen(priceRm) : null;

  // Variant preview totals
  const activeVariants = variants.filter((v) => v.active);
  const activeVariantTotal = activeVariants.reduce(
    (sum, v) =>
      sum + Math.max(0, Number.parseInt(String(v.quantity || "0"), 10) || 0),
    0
  );
  const minVariantSen = activeVariants.reduce<number | null>((min, v) => {
    const p = parseRmToSen(v.priceRm);
    if (!p.ok) return min;
    return min === null || p.sen < min ? p.sen : min;
  }, null);
  const maxVariantSen = activeVariants.reduce<number | null>((max, v) => {
    const p = parseRmToSen(v.priceRm);
    if (!p.ok) return max;
    return max === null || p.sen > max ? p.sen : max;
  }, null);

  const previewPriceSen =
    hasVariants && supportsVariants && minVariantSen !== null
      ? minVariantSen
      : parsedPrice?.ok
        ? parsedPrice.sen
        : 0;
  const previewHasPriceRange = Boolean(
    hasVariants &&
      supportsVariants &&
      minVariantSen !== null &&
      maxVariantSen !== null &&
      maxVariantSen > minVariantSen
  );

  const previewCategoryName =
    selectableCategories.find((c) => c.id === effectiveCategoryId)?.name ??
    "Category";

  const showSuccessModal =
    state.status === "success" &&
    Boolean(state.message) &&
    dismissedSuccessId !== (state.createdId ?? state.message ?? "done");

  useEffect(() => {
    if (!showSuccessModal) return;
    function onKeyDown(e: KeyboardEvent) {
      if (e.key === "Escape") {
        setDismissedSuccessId(state.createdId ?? state.message ?? "done");
      }
    }
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [showSuccessModal, state.createdId, state.message]);

  function handleAddPhotos(e: React.ChangeEvent<HTMLInputElement>) {
    const files = Array.from(e.target.files ?? []);
    e.target.value = "";
    if (files.length === 0) return;

    const remaining = MAX_LISTING_PHOTOS - photos.length;
    if (remaining <= 0) {
      setPhotoError(`Maximum ${MAX_LISTING_PHOTOS} photos allowed.`);
      return;
    }

    const validFiles: File[] = [];
    let firstInvalidError: string | null = null;
    for (const file of files) {
      const check = validateImageFileMeta(file);
      if (!check.ok) {
        if (!firstInvalidError) firstInvalidError = check.error;
      } else {
        validFiles.push(file);
      }
    }

    const slice = validFiles.slice(0, remaining);
    if (firstInvalidError) {
      setPhotoError(firstInvalidError);
    } else if (validFiles.length > remaining) {
      setPhotoError(
        `Only ${remaining} more photo(s) added (max ${MAX_LISTING_PHOTOS}).`
      );
    } else {
      setPhotoError(null);
    }

    slice.forEach((file) => {
      const reader = new FileReader();
      reader.onload = () => {
        if (typeof reader.result === "string") {
          setPhotos((prev) => {
            if (prev.length >= MAX_LISTING_PHOTOS) return prev;
            return [
              ...prev,
              {
                id: `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
                file,
                previewUrl: reader.result as string,
              },
            ];
          });
        }
      };
      reader.readAsDataURL(file);
    });
  }

  function reorderPhoto(fromIdx: number, toIdx: number) {
    if (
      fromIdx === toIdx ||
      fromIdx < 0 ||
      toIdx < 0 ||
      fromIdx >= photos.length ||
      toIdx >= photos.length
    ) {
      return;
    }
    setPhotos((prev) => {
      const copy = [...prev];
      const [moved] = copy.splice(fromIdx, 1);
      if (moved) copy.splice(toIdx, 0, moved);
      return copy;
    });
  }

  function movePhoto(index: number, delta: number) {
    const nextIdx = index + delta;
    if (nextIdx < 0 || nextIdx >= photos.length) return;
    reorderPhoto(index, nextIdx);
  }

  function makeCoverPhoto(index: number) {
    if (index <= 0 || index >= photos.length) return;
    setPhotos((prev) => {
      const copy = [...prev];
      const [chosen] = copy.splice(index, 1);
      if (chosen) copy.unshift(chosen);
      return copy;
    });
  }

  function getAssignedPhotoOptions(photoKey: string): string[] {
    return Object.entries(optionPhotoMap)
      .filter(([, mappedKey]) => mappedKey === photoKey)
      .map(([option]) => option);
  }

  function removePhotoConfirmed(index: number) {
    const target = photos[index];
    setPhotoError(null);
    setPendingPhotoRemovalIdx(null);
    setPhotos((prev) => prev.filter((_, i) => i !== index));
    if (target) {
      setOptionPhotoMap((prev) => {
        let changed = false;
        const next: Record<string, string | null> = {};
        for (const [k, v] of Object.entries(prev)) {
          if (v === target.id) {
            next[k] = null;
            changed = true;
          } else {
            next[k] = v;
          }
        }
        return changed ? next : prev;
      });
      setVariants((prev) =>
        prev.map((row) =>
          row.imagePath === target.id ? { ...row, imagePath: null } : row
        )
      );
    }
  }

  function removePhoto(index: number) {
    const target = photos[index];
    if (!target) return;
    if (hasVariants && supportsVariants) {
      const assigned = getAssignedPhotoOptions(target.id);
      if (assigned.length > 0) {
        setPendingPhotoRemovalIdx(index);
        return;
      }
    }
    removePhotoConfirmed(index);
  }

  async function handleUploadSharedPhoto(
    file: File
  ): Promise<SharedListingPhotoRef | null> {
    const metaCheck = validateImageFileMeta(file);
    if (!metaCheck.ok) {
      setPhotoError(metaCheck.error);
      return null;
    }
    if (photos.length >= MAX_LISTING_PHOTOS) {
      setPhotoError(`Maximum ${MAX_LISTING_PHOTOS} photos reached.`);
      return null;
    }
    const previewUrl = await new Promise<string | null>((resolve) => {
      const reader = new FileReader();
      reader.onload = () =>
        resolve(typeof reader.result === "string" ? reader.result : null);
      reader.onerror = () => resolve(null);
      reader.readAsDataURL(file);
    });
    if (!previewUrl) {
      setPhotoError("Failed to read uploaded photo.");
      return null;
    }
    const id = `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
    setPhotoError(null);
    setPhotos((prev) => {
      if (prev.length >= MAX_LISTING_PHOTOS) return prev;
      return [...prev, { id, file, previewUrl }];
    });
    return {
      key: id,
      url: previewUrl,
      storagePath: null,
    };
  }

  const sharedPhotos: SharedListingPhotoRef[] = photos.map((p) => ({
    key: p.id,
    url: p.previewUrl,
    storagePath: null,
  }));

  const serializedOptionGroups = variationGroups
    .map((g) => g.name.trim())
    .filter((name) => name.length > 0);

  async function prepareSubmission(formData: FormData) {
    formData.delete("photos");
    for (const photo of photos) {
      formData.append("photos", photo.file);
    }
    formData.set("photoKeysJson", JSON.stringify(photos.map((p) => p.id)));
    formData.set("hasVariants", hasVariants && supportsVariants ? "on" : "");
    formData.set("variationPhotoGroup", photoGroupName ?? "");
    formData.set("optionGroupsJson", JSON.stringify(serializedOptionGroups));
    formData.set("variantsJson", JSON.stringify(variants));
    formData.set("categoryId", effectiveCategoryId);
  }

  function resetFormForAnother() {
    setTitle("");
    setDescription("");
    setPriceRm("");
    setQuantity("1");
    setAllowOffers(false);
    setRulesAcknowledged(false);
    setFoodFormVersion((version) => version + 1);
    setFoodMode("ready");
    setPhotos([]);
    setPhotoError(null);
    setPendingPhotoRemovalIdx(null);
    setAdjustingPhotoIdx(null);
    setHasVariants(false);
    setVariationGroups([{ name: "", options: [] }]);
    setPhotoGroupName(null);
    setOptionPhotoMap({});
    setVariants([]);
    setDismissedSuccessId(null);
    resetSubmission();
  }

  const adjustingPhoto =
    adjustingPhotoIdx !== null ? photos[adjustingPhotoIdx] ?? null : null;

  return (
    <>
      <div className="grid grid-cols-1 gap-5 lg:grid-cols-[minmax(0,1fr)_316px] lg:items-start">
        <form
          onSubmit={(event) => submit(event, prepareSubmission)}
          className="space-y-4"
        >
          <input
            type="hidden"
            name="optionGroupsJson"
            value={JSON.stringify(serializedOptionGroups)}
          />
          <input
            type="hidden"
            name="variantsJson"
            value={JSON.stringify(variants)}
          />
          <input
            type="hidden"
            name="variationPhotoGroup"
            value={photoGroupName ?? ""}
          />
          <input
            type="hidden"
            name="photoKeysJson"
            value={JSON.stringify(photos.map((p) => p.id))}
          />

          {!storefrontName ? (
            <div className="rounded-2xl border border-[#CBECE7] bg-[#F2FAFA] px-4 py-3 text-xs font-medium text-[#006B6E] sm:text-[13px]">
              Your campus storefront will be initialized automatically when you
              save or publish your first listing.
            </div>
          ) : null}

          {state.status === "error" && state.message ? (
            <div
              role="alert"
              className="rounded-2xl border border-[#FECDCA] bg-[#FEF2F2] px-4 py-3 text-sm font-medium text-[#B42318]"
            >
              {state.message}
            </div>
          ) : null}

          {/* Card 1: Listing Type & Basics */}
          <section className={CARD_CLASS}>
            <fieldset>
              <legend className="text-[15.5px] font-bold tracking-[-0.015em] text-[#14121A]">
                Listing Type &amp; Basics{" "}
                <span className="text-[#B42318]">*</span>
              </legend>
              <p className="mt-0.5 text-xs text-[#6B6779]">
                Choose what you are offering and describe it clearly for UMS
                buyers.
              </p>
              <input type="hidden" name="listingType" value={listingType} />

              <div className="mt-3.5 grid grid-cols-1 gap-2.5 sm:grid-cols-2 xl:grid-cols-4">
                {LISTING_TYPES.map((type) => {
                  const Icon = type.icon;
                  const active = listingType === type.id;
                  return (
                    <button
                      key={type.id}
                      type="button"
                      onClick={() => {
                        setListingType(type.id);
                        if (type.id !== "preloved" && type.id !== "business") {
                          setAllowOffers(false);
                        }
                        if (type.id !== "business" && type.id !== "food") {
                          setHasVariants(false);
                        }
                      }}
                      aria-pressed={active}
                      className={`bu-press flex cursor-pointer items-start gap-2.5 rounded-2xl border p-3.5 text-left transition-colors ${
                        active
                          ? "border-[#4E2A84] bg-[#F5F0FC] text-[#4E2A84] ring-1 ring-[#4E2A84]/15"
                          : "border-[#E2E0EB] bg-white text-[#14121A] hover:border-[#4E2A84]/40 hover:bg-[#FAF9FC]"
                      }`}
                    >
                      <span
                        className={`mt-0.5 flex h-8 w-8 shrink-0 items-center justify-center rounded-xl ${
                          active
                            ? "bg-white text-[#4E2A84] shadow-xs"
                            : "bg-[#F4F2F8] text-[#4A4656]"
                        }`}
                      >
                        <Icon className="h-4 w-4" aria-hidden="true" />
                      </span>
                      <span className="min-w-0">
                        <span className="block text-[13px] font-bold leading-tight">
                          {type.label}
                        </span>
                        <span className="mt-0.5 block text-[11.5px] leading-snug text-[#6B6779]">
                          {type.desc}
                        </span>
                      </span>
                    </button>
                  );
                })}
              </div>
            </fieldset>

            <div className="mt-5 grid grid-cols-1 gap-4 sm:grid-cols-2">
              <div className="sm:col-span-2">
                <label
                  htmlFor="title"
                  className="block text-[13.5px] font-semibold text-[#14121A]"
                >
                  Listing Title <span className="text-[#B42318]">*</span>
                </label>
                <input
                  id="title"
                  name="title"
                  type="text"
                  required
                  value={title}
                  onChange={(e) => setTitle(e.target.value)}
                  placeholder={
                    isService
                      ? "e.g. Canva Poster & Presentation Design for UMS Clubs"
                      : "e.g. Casio FX-570EX Scientific Calculator"
                  }
                  className={INPUT_CLASS}
                />
              </div>

              <div>
                <label
                  htmlFor="categoryId"
                  className="block text-[13.5px] font-semibold text-[#14121A]"
                >
                  Category <span className="text-[#B42318]">*</span>
                </label>
                <select
                  id="categoryId"
                  name="categoryId"
                  required
                  value={effectiveCategoryId}
                  onChange={(e) => setCategoryId(e.target.value)}
                  className={INPUT_CLASS}
                >
                  {selectableCategories.map((cat) => (
                    <option key={cat.id} value={cat.id}>
                      {cat.name}
                    </option>
                  ))}
                </select>
              </div>

              <div>
                <label
                  htmlFor="collectionAreaId"
                  className="block text-[13.5px] font-semibold text-[#14121A]"
                >
                  Campus Collection Area{" "}
                  {!isService ? (
                    <span className="text-[#B42318]">*</span>
                  ) : (
                    <span className="font-normal text-[#6B6779]">
                      (optional)
                    </span>
                  )}
                </label>
                <select
                  id="collectionAreaId"
                  name="collectionAreaId"
                  required={!isService}
                  value={collectionAreaId}
                  onChange={(e) => setCollectionAreaId(e.target.value)}
                  className={INPUT_CLASS}
                >
                  <option value="">Select campus meetup area</option>
                  {collectionAreas.map((area) => (
                    <option key={area.id} value={area.id}>
                      {area.name}
                    </option>
                  ))}
                </select>
              </div>

              {!isService && !isFood ? (
                <div>
                  <label
                    htmlFor="condition"
                    className="block text-[13.5px] font-semibold text-[#14121A]"
                  >
                    Item Condition <span className="text-[#B42318]">*</span>
                  </label>
                  <select
                    id="condition"
                    name="condition"
                    required
                    value={condition}
                    onChange={(e) => setCondition(e.target.value)}
                    className={INPUT_CLASS}
                  >
                    {CONDITIONS.map((cond) => (
                      <option key={cond} value={cond}>
                        {cond}
                      </option>
                    ))}
                  </select>
                </div>
              ) : (
                <input type="hidden" name="condition" value="" />
              )}

              <div className="sm:col-span-2">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <label
                    htmlFor="description"
                    className="block text-[13.5px] font-semibold text-[#14121A]"
                  >
                    Description <span className="text-[#B42318]">*</span>
                  </label>
                </div>
                <div className="mt-1.5">
                  <AiListingDescriptionAssistant
                    listingType={listingType}
                    getContext={() => ({
                      title,
                      categoryName: categories.find((c) => c.id === categoryId)?.name,
                      condition: listingType === "preloved" ? condition : undefined,
                      existingDescription: description,
                      foodMode: listingType === "food" ? (foodMode === "pre_order" ? "Pre-order food" : "Ready-stock packaged food") : undefined,
                    })}
                    onUseDescription={(text) => setDescription(text)}
                  />
                </div>
                <textarea
                  id="description"
                  name="description"
                  rows={4}
                  minLength={20}
                  maxLength={3000}
                  required
                  value={description}
                  onChange={(e) => setDescription(e.target.value)}
                  placeholder="Describe item details, specs, any wear or defects, or service scope and turnaround notes."
                  className="mt-1.5 w-full rounded-xl border border-[#E2E0EB] bg-[#FAF9FC] px-3.5 py-2.5 text-sm text-[#14121A] placeholder:text-[#767185] transition-colors focus:border-[#4E2A84] focus:bg-white focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#4E2A84]"
                />
                <p className="mt-1 text-xs text-[#6B6779]">
                  Between 20 and 3,000 characters required for drafts and
                  published listings.
                </p>
              </div>
            </div>
          </section>

          {/* Card 2: Pricing, Stock & Availability (plus Variations) */}
          <section className={CARD_CLASS}>
            <h2 className="text-[15.5px] font-bold tracking-[-0.015em] text-[#14121A]">
              {isFood
                ? "Pricing, Stock & Food Availability"
                : supportsVariants
                  ? "Pricing, Stock & Variations"
                  : "Pricing & Stock"}
            </h2>
            <p className="mt-0.5 text-xs text-[#6B6779]">
              Set transparent RM pricing and available inventory.
            </p>

            <div className="mt-4 grid grid-cols-1 gap-4 sm:grid-cols-2">
              {hasVariants && supportsVariants ? (
                <>
                  <input
                    type="hidden"
                    name="priceRm"
                    value={
                      minVariantSen !== null
                        ? (minVariantSen / 100).toFixed(2)
                        : priceRm
                    }
                  />
                  <input
                    type="hidden"
                    name="quantity"
                    value={String(activeVariantTotal)}
                  />
                </>
              ) : (
                <>
                  <div>
                    <label
                      htmlFor="priceRm"
                      className="block text-[13.5px] font-semibold text-[#14121A]"
                    >
                      Price (RM) <span className="text-[#B42318]">*</span>
                    </label>
                    <div className="relative mt-1.5">
                      <span className="pointer-events-none absolute top-1/2 left-3.5 -translate-y-1/2 text-xs font-bold text-[#6B6779]">
                        RM
                      </span>
                      <input
                        id="priceRm"
                        name="priceRm"
                        type="text"
                        inputMode="decimal"
                        required
                        value={priceRm}
                        onChange={(e) => setPriceRm(e.target.value)}
                        placeholder="15.00"
                        className="tabular-price h-11 w-full rounded-xl border border-[#E2E0EB] bg-[#FAF9FC] pr-3.5 pl-10 text-sm font-bold text-[#14121A] placeholder:font-normal placeholder:text-[#767185] transition-colors focus:border-[#4E2A84] focus:bg-white focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#4E2A84]"
                      />
                    </div>
                    {parsedPrice ? (
                      <p
                        className={`mt-1 text-xs font-medium ${
                          parsedPrice.ok ? "text-[#008386]" : "text-[#B42318]"
                        }`}
                      >
                        {parsedPrice.ok
                          ? `Stored as RM ${(parsedPrice.sen / 100).toFixed(2)}`
                          : parsedPrice.error}
                      </p>
                    ) : null}
                  </div>

                  {!isService ? (
                    <div>
                      <label
                        htmlFor="quantity"
                        className="block text-[13.5px] font-semibold text-[#14121A]"
                      >
                        Quantity <span className="text-[#B42318]">*</span>
                      </label>
                      <input
                        id="quantity"
                        name="quantity"
                        type="number"
                        min={1}
                        max={999}
                        value={quantity}
                        onChange={(e) => setQuantity(e.target.value)}
                        required
                        className={`${INPUT_CLASS} tabular-price font-bold`}
                      />
                    </div>
                  ) : (
                    <input type="hidden" name="quantity" value="1" />
                  )}
                </>
              )}

              {isFood ? (
                <FoodAvailabilityFields
                  key={foodFormVersion}
                  onModeChange={setFoodMode}
                />
              ) : null}

              {supportsVariants ? (
                <div className="sm:col-span-2">
                  <VariationsInventoryManager
                    enabled={hasVariants}
                    onToggleEnabled={setHasVariants}
                    groups={variationGroups}
                    variants={variants}
                    photoGroupName={photoGroupName}
                    optionPhotoMap={optionPhotoMap}
                    sharedPhotos={sharedPhotos}
                    defaultPriceRm={priceRm || "15.00"}
                    onChangeState={(next) => {
                      setVariationGroups(next.groups);
                      setVariants(next.variants);
                      setPhotoGroupName(next.photoGroupName);
                      setOptionPhotoMap(next.optionPhotoMap);
                    }}
                    onUploadSharedPhoto={handleUploadSharedPhoto}
                  />
                </div>
              ) : null}
            </div>
          </section>

          {/* Card 3: Listing Photos (with Storefront-style Adjust Photo dialog) */}
          <section className={CARD_CLASS}>
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div>
                <h2 className="text-[15.5px] font-bold tracking-[-0.015em] text-[#14121A]">
                  Listing Photos ({photos.length}/{MAX_LISTING_PHOTOS})
                </h2>
                <p className="mt-0.5 text-xs text-[#6B6779]">
                  The first photo is your cover. Drag to reorder, set cover, or
                  click Adjust to frame each photo.
                </p>
              </div>
              {photos.length < MAX_LISTING_PHOTOS ? (
                <button
                  type="button"
                  onClick={() => fileInputRef.current?.click()}
                  className="bu-press inline-flex cursor-pointer items-center gap-1.5 rounded-xl border border-[#E2E0EB] bg-white px-3.5 py-2 text-xs font-semibold text-[#4E2A84] transition-colors hover:border-[#4E2A84] hover:bg-[#FAF7FE]"
                >
                  <ImagePlus className="h-4 w-4" aria-hidden="true" />
                  <span>Add Photos</span>
                </button>
              ) : null}
            </div>

            <input
              ref={fileInputRef}
              id="photos"
              name="photos"
              type="file"
              accept="image/jpeg,image/png,image/webp"
              multiple
              onChange={handleAddPhotos}
              className="sr-only"
            />

            {photoError ? (
              <p
                role="alert"
                className="mt-2.5 text-xs font-semibold text-[#B42318]"
              >
                {photoError}
              </p>
            ) : null}

            {pendingPhotoRemovalIdx !== null &&
            photos[pendingPhotoRemovalIdx] ? (
              <div className="mt-3 flex flex-wrap items-center justify-between gap-2 rounded-xl border border-[#F5D0A9] bg-[#FEF3E6] px-3.5 py-2.5 text-xs text-[#93370D]">
                <div className="flex items-start gap-2">
                  <AlertTriangle
                    className="mt-0.5 h-4 w-4 shrink-0 text-[#B54708]"
                    aria-hidden="true"
                  />
                  <span>
                    Photo #{pendingPhotoRemovalIdx + 1} is currently assigned to
                    variation option{" "}
                    <strong>
                      {getAssignedPhotoOptions(
                        photos[pendingPhotoRemovalIdx]!.id
                      ).join(", ")}
                    </strong>
                    . Removing it will clear those variation photos.
                  </span>
                </div>
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    onClick={() => setPendingPhotoRemovalIdx(null)}
                    className="cursor-pointer rounded-lg border border-[#F5D0A9] bg-white px-2.5 py-1 text-xs font-semibold text-[#93370D] hover:bg-[#FEF3E6]"
                  >
                    Keep Photo
                  </button>
                  <button
                    type="button"
                    onClick={() => removePhotoConfirmed(pendingPhotoRemovalIdx)}
                    className="cursor-pointer rounded-lg bg-[#B42318] px-2.5 py-1 text-xs font-semibold text-white hover:bg-[#991B1B]"
                  >
                    Remove Photo
                  </button>
                </div>
              </div>
            ) : null}

            {photos.length > 0 ? (
              <div className="mt-4 grid grid-cols-2 gap-3 sm:grid-cols-3">
                {photos.map((photo, idx) => (
                  <div
                    key={photo.id}
                    draggable
                    onDragStart={(e) => {
                      setDragPhotoIdx(idx);
                      e.dataTransfer.effectAllowed = "move";
                    }}
                    onDragOver={(e) => {
                      e.preventDefault();
                      e.dataTransfer.dropEffect = "move";
                      if (dragOverIdx !== idx) setDragOverIdx(idx);
                    }}
                    onDragLeave={() => {
                      if (dragOverIdx === idx) setDragOverIdx(null);
                    }}
                    onDrop={(e) => {
                      e.preventDefault();
                      if (dragPhotoIdx !== null) {
                        reorderPhoto(dragPhotoIdx, idx);
                      }
                      setDragPhotoIdx(null);
                      setDragOverIdx(null);
                    }}
                    onDragEnd={() => {
                      setDragPhotoIdx(null);
                      setDragOverIdx(null);
                    }}
                    className={`cursor-grab overflow-hidden rounded-2xl border bg-white shadow-[0_1px_4px_rgba(20,18,26,0.04)] transition active:cursor-grabbing ${
                      dragOverIdx === idx && dragPhotoIdx !== idx
                        ? "border-[#4E2A84] ring-2 ring-[#4E2A84]/25"
                        : idx === 0
                          ? "border-[#4E2A84]/45"
                          : "border-[#E2E0EB]"
                    } ${dragPhotoIdx === idx ? "opacity-55" : ""}`}
                  >
                    <div className="relative aspect-[1/0.94] w-full bg-[#F3F1F7]">
                      {/* eslint-disable-next-line @next/next/no-img-element */}
                      <img
                        src={photo.previewUrl}
                        alt={`Listing photo ${idx + 1}`}
                        draggable={false}
                        className="h-full w-full object-cover select-none"
                      />
                      {idx === 0 ? (
                        <span className="absolute top-2 left-2 rounded-full bg-[#4E2A84] px-2.5 py-0.5 text-[10px] font-bold uppercase tracking-wide text-white shadow-xs">
                          Cover
                        </span>
                      ) : null}
                      <span
                        title="Drag to reorder"
                        className="absolute top-2 right-2 flex h-6 w-6 items-center justify-center rounded-lg bg-white/90 text-[#4A4656] shadow-xs"
                      >
                        <GripVertical
                          className="h-3.5 w-3.5"
                          aria-hidden="true"
                        />
                      </span>
                    </div>

                    <div className="space-y-1.5 border-t border-[#F0EEF3] p-2">
                      <button
                        type="button"
                        onClick={() => setAdjustingPhotoIdx(idx)}
                        className="bu-press flex w-full cursor-pointer items-center justify-center gap-1.5 rounded-lg border border-[#E2E0EB] bg-[#FAF9FC] py-1.5 text-xs font-semibold text-[#4E2A84] transition-colors hover:border-[#4E2A84] hover:bg-white"
                      >
                        <Crop className="h-3.5 w-3.5" aria-hidden="true" />
                        <span>Adjust</span>
                      </button>

                      <div className="flex items-center justify-between gap-1">
                        <div className="flex items-center gap-1">
                          <button
                            type="button"
                            onClick={() => movePhoto(idx, -1)}
                            disabled={idx === 0}
                            aria-label="Move photo left"
                            className="flex h-7 w-7 cursor-pointer items-center justify-center rounded-lg border border-[#E2E0EB] bg-white text-[#4A4656] hover:border-[#4E2A84] hover:text-[#4E2A84] disabled:cursor-not-allowed disabled:opacity-30"
                          >
                            <ArrowLeft className="h-3.5 w-3.5" />
                          </button>
                          <button
                            type="button"
                            onClick={() => movePhoto(idx, 1)}
                            disabled={idx === photos.length - 1}
                            aria-label="Move photo right"
                            className="flex h-7 w-7 cursor-pointer items-center justify-center rounded-lg border border-[#E2E0EB] bg-white text-[#4A4656] hover:border-[#4E2A84] hover:text-[#4E2A84] disabled:cursor-not-allowed disabled:opacity-30"
                          >
                            <ArrowRight className="h-3.5 w-3.5" />
                          </button>
                          {idx > 0 ? (
                            <button
                              type="button"
                              onClick={() => makeCoverPhoto(idx)}
                              title="Set as cover photo"
                              className="inline-flex h-7 cursor-pointer items-center gap-1 rounded-lg border border-[#E2E0EB] bg-white px-2 text-[11px] font-semibold text-[#4E2A84] hover:border-[#4E2A84] hover:bg-[#FAF7FE]"
                            >
                              <Star className="h-3 w-3" />
                              <span>Cover</span>
                            </button>
                          ) : null}
                        </div>
                        <button
                          type="button"
                          onClick={() => removePhoto(idx)}
                          aria-label="Remove photo"
                          className="flex h-7 w-7 cursor-pointer items-center justify-center rounded-lg border border-[#E2E0EB] bg-white text-[#6B6779] hover:border-[#FECDCA] hover:bg-[#FEF2F2] hover:text-[#B42318]"
                        >
                          <Trash2 className="h-3.5 w-3.5" />
                        </button>
                      </div>
                    </div>
                  </div>
                ))}
              </div>
            ) : (
              <button
                type="button"
                onClick={() => fileInputRef.current?.click()}
                className="mt-3.5 flex w-full cursor-pointer flex-col items-center justify-center gap-2 rounded-2xl border border-dashed border-[#D5CFE3] bg-[#FAF9FC] px-4 py-8 text-center transition-colors hover:border-[#4E2A84]/55 hover:bg-[#F7F4FC]"
              >
                <span className="flex h-10 w-10 items-center justify-center rounded-2xl bg-[#EDE5F6] text-[#4E2A84]">
                  <ImagePlus className="h-5 w-5" aria-hidden="true" />
                </span>
                <span className="text-[13px] font-semibold text-[#14121A]">
                  Click to upload up to {MAX_LISTING_PHOTOS} JPG, PNG, or WebP
                  photos
                </span>
                <span className="text-xs text-[#6B6779]">
                  Max 5 MB each · Adjust framing after upload
                </span>
              </button>
            )}
          </section>

          {/* Card 4: Preferences & Rules */}
          <section className={CARD_CLASS}>
            <div className="space-y-3.5">
              {supportsBargaining ? (
                <label className="flex cursor-pointer items-start gap-2.5 text-sm text-[#14121A]">
                  <input
                    type="checkbox"
                    name="allowOffers"
                    checked={allowOffers}
                    onChange={(e) => setAllowOffers(e.target.checked)}
                    className="mt-0.5 h-4 w-4 rounded accent-[#4E2A84]"
                  />
                  <span>
                    <span className="font-semibold">
                      Allow price negotiation
                    </span>
                    <span className="mt-0.5 block text-xs text-[#6B6779]">
                      Let buyers make offers and negotiate the final price
                      through chat.
                    </span>
                  </span>
                </label>
              ) : null}

              <label className="flex cursor-pointer items-start gap-2.5 text-sm text-[#14121A]">
                <input
                  type="checkbox"
                  name="rulesAcknowledged"
                  checked={rulesAcknowledged}
                  onChange={(e) => setRulesAcknowledged(e.target.checked)}
                  className="mt-0.5 h-4 w-4 rounded accent-[#4E2A84]"
                />
                <span>
                  <span className="font-semibold">
                    I confirm this listing follows UMS campus marketplace rules
                  </span>{" "}
                  <span className="text-xs text-[#6B6779]">
                    (required to publish)
                  </span>
                </span>
              </label>
            </div>
          </section>

          {/* Sticky Bottom Action Bar */}
          <div className="sticky bottom-3 z-20 flex flex-wrap items-center justify-end gap-2.5 rounded-[18px] border border-[#E2E0EB] bg-white/95 px-4 py-3 shadow-[0_8px_24px_rgba(20,18,26,0.08)] backdrop-blur-md">
            {state.status === "success" && !showSuccessModal ? (
              <button
                type="button"
                onClick={resetFormForAnother}
                className="mr-auto cursor-pointer text-sm font-semibold text-[#4E2A84] hover:underline"
              >
                Create Another
              </button>
            ) : null}

            <button
              type="submit"
              name="intent"
              value="draft"
              disabled={pending || state.status === "success"}
              className="bu-press inline-flex h-10 cursor-pointer items-center gap-2 rounded-xl border border-[#E2E0EB] bg-white px-4 text-sm font-semibold text-[#14121A] transition-colors hover:border-[#4E2A84] hover:text-[#4E2A84] disabled:cursor-not-allowed disabled:opacity-55"
            >
              <FileText className="h-4 w-4" aria-hidden="true" />
              <span>{pending ? "Saving..." : "Save as Draft"}</span>
            </button>

            <button
              type="submit"
              name="intent"
              value="published"
              disabled={pending || state.status === "success"}
              className="bu-press inline-flex h-10 cursor-pointer items-center gap-2 rounded-xl bg-[#4E2A84] px-5 text-sm font-semibold text-white shadow-[0_2px_8px_rgba(78,42,132,0.25)] transition-colors hover:bg-[#381C63] disabled:cursor-not-allowed disabled:opacity-55"
            >
              <Send className="h-4 w-4" aria-hidden="true" />
              <span>{pending ? "Publishing..." : "Publish Listing"}</span>
            </button>
          </div>
        </form>

        {/* Clean Focused Live Card Preview (Right Column) */}
        <ListingCardPreview
          coverUrl={photos[0]?.previewUrl ?? null}
          title={title}
          listingType={listingType}
          categoryName={previewCategoryName}
          priceSen={previewPriceSen}
          hasPriceRange={previewHasPriceRange}
          isPreOrder={isFood && foodMode === "pre_order"}
          sellerDisplayName={sellerDisplayName}
        />
      </div>

      {/* Storefront-Style Canvas Image Adjustment Dialog */}
      <StorefrontImageAdjustDialog
        open={Boolean(adjustingPhoto)}
        kind="listing"
        sourceUrl={adjustingPhoto?.previewUrl ?? null}
        sourceMimeType={adjustingPhoto?.file.type || "image/jpeg"}
        onCancel={() => setAdjustingPhotoIdx(null)}
        onApply={({ file, previewUrl }) => {
          if (adjustingPhotoIdx === null) return;
          setPhotos((prev) =>
            prev.map((item, idx) =>
              idx === adjustingPhotoIdx ? { ...item, file, previewUrl } : item
            )
          );
          setAdjustingPhotoIdx(null);
        }}
      />

      {/* Create Listing Success Confirmation Modal */}
      {showSuccessModal ? (
        <div
          role="dialog"
          aria-modal="true"
          aria-labelledby="create-success-title"
          className="fixed inset-0 z-50 flex items-center justify-center bg-[#14121A]/55 p-4 backdrop-blur-[2px]"
          onClick={() =>
            setDismissedSuccessId(state.createdId ?? state.message ?? "done")
          }
        >
          <div
            className="w-full max-w-md rounded-[20px] border border-[#E2E0EB] bg-white p-6 shadow-[0_16px_48px_rgba(20,18,26,0.22)]"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-start justify-between gap-3">
              <div className="flex items-center gap-3">
                <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-2xl bg-[#ECFDF3] text-[#027A48]">
                  <CheckCircle2 className="h-5 w-5" aria-hidden="true" />
                </span>
                <div>
                  <h2
                    id="create-success-title"
                    className="text-base font-bold text-[#14121A]"
                  >
                    Listing Saved!
                  </h2>
                  <p className="mt-0.5 text-xs text-[#6B6779]">
                    {state.message}
                  </p>
                </div>
              </div>
              <button
                type="button"
                onClick={() =>
                  setDismissedSuccessId(
                    state.createdId ?? state.message ?? "done"
                  )
                }
                aria-label="Close confirmation"
                className="cursor-pointer rounded-lg p-1 text-[#6B6779] hover:bg-[#F0EEF3]"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            <div className="mt-5 flex flex-wrap justify-end gap-2.5">
              <button
                type="button"
                onClick={resetFormForAnother}
                className="bu-press cursor-pointer rounded-xl border border-[#E2E0EB] bg-white px-3.5 py-2 text-xs font-semibold text-[#14121A] hover:border-[#4E2A84] hover:text-[#4E2A84]"
              >
                Create Another
              </button>
              {state.createdId ? (
                <Link
                  href={`/sell/${encodeURIComponent(state.createdId)}`}
                  className="bu-press rounded-xl border border-[#4E2A84] bg-white px-3.5 py-2 text-xs font-semibold text-[#4E2A84] hover:bg-[#FAF7FE]"
                >
                  Edit Listing
                </Link>
              ) : null}
              <Link
                href="/seller/listings"
                className="bu-press inline-flex items-center gap-1.5 rounded-xl bg-[#4E2A84] px-4 py-2 text-xs font-semibold text-white hover:bg-[#381C63]"
              >
                <span>My Listings</span>
                <ArrowRight className="h-3.5 w-3.5" />
              </Link>
            </div>
          </div>
        </div>
      ) : null}
    </>
  );
}
