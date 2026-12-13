"use client";

import { useEffect, useRef, useState } from "react";
import Image from "next/image";
import Link from "next/link";
import { AiListingDescriptionAssistant } from "@/components/ai/AiListingDescriptionAssistant";
import {
  AlertTriangle,
  Archive,
  ArrowLeft,
  ArrowRight,
  Briefcase,
  CheckCircle2,
  Crop,
  ExternalLink,
  FileText,
  GripVertical,
  ImagePlus,
  RotateCcw,
  Send,
  ShieldAlert,
  Star,
  Tag,
  Trash2,
  Utensils,
  Wrench,
  X,
} from "lucide-react";
import { updateListingAction } from "@/app/seller/actions";
import { DeleteListingButton } from "@/components/seller/DeleteListingButton";
import { FoodAvailabilityFields } from "@/components/seller/FoodAvailabilityFields";
import { ListingCardPreview } from "@/components/seller/ListingCardPreview";
import { useListingSubmission } from "@/components/seller/useListingSubmission";
import { VariationsInventoryManager } from "@/components/seller/VariationsInventoryManager";
import { StorefrontImageAdjustDialog } from "@/components/storefront/StorefrontImageAdjustDialog";
import type {
  CollectionAreaOption,
  EditablePhotoItem,
  SellerListingDetail,
} from "@/lib/seller/data";
import type { VariantDraftInput } from "@/lib/seller/listing-edit";
import {
  MAX_LISTING_PHOTOS,
  parseRmToSen,
  validateImageFileMeta,
  type SellListingKind,
} from "@/lib/seller/validation";
import {
  extractVariationSetupFromVariants,
  type SharedListingPhotoRef,
  type VariationGroupConfig,
} from "@/lib/seller/variations";
import type { Category } from "@/types/marketplace";

interface EditListingFormProps {
  listing: SellerListingDetail;
  categories: Category[];
  collectionAreas: CollectionAreaOption[];
  sellerDisplayName?: string;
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
  "mt-1.5 h-11 w-full rounded-xl border border-[#E2E0EB] bg-[#FAF9FC] px-3.5 text-sm text-[#14121A] placeholder:text-[#767185] transition-colors focus:border-[#4E2A84] focus:bg-white focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#4E2A84] disabled:cursor-not-allowed disabled:bg-[#F0EEF3] disabled:text-[#6B6779]";

const CARD_CLASS =
  "rounded-[20px] border border-[#E2E0EB] bg-white p-5 shadow-[0_2px_10px_rgba(20,18,26,0.04)] sm:p-6";

function statusDisplayText(
  status: string,
  availableStock: number,
  isService: boolean
) {
  if (status === "removed" || status === "banned" || status === "hidden") {
    return {
      label: "Moderated",
      cls: "bg-[#FEF2F2] text-[#B42318]",
      dot: "bg-[#B42318]",
    };
  }
  if (status === "published" && !isService && availableStock === 0) {
    return {
      label: "Out of Stock",
      cls: "bg-[#FEF2F2] text-[#B42318]",
      dot: "bg-[#B42318]",
    };
  }
  if (status === "published") {
    return {
      label: "Live",
      cls: "bg-[#ECFDF3] text-[#027A48]",
      dot: "bg-[#027A48]",
    };
  }
  if (status === "archived") {
    return {
      label: "Archived",
      cls: "bg-[#F0EEF3] text-[#5B5668]",
      dot: "bg-[#6B6779]",
    };
  }
  return {
    label: "Draft",
    cls: "bg-[#F0EEF3] text-[#5B5668]",
    dot: "bg-[#6B6779]",
  };
}

type AdjustingTarget =
  | { source: "kept"; index: number; path: string; url: string }
  | { source: "new"; id: string; url: string; mimeType: string };

// UI: EDIT LISTING FORM — Edit listing fields, images, stock/variations, and Save Changes button (/sell/[id])
export function EditListingForm({
  listing,
  categories,
  collectionAreas,
  sellerDisplayName = "UMS Student",
}: EditListingFormProps) {
  const { state, pending, submit } = useListingSubmission(updateListingAction);
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const [submitCount, setSubmitCount] = useState(0);
  const [dismissedCount, setDismissedCount] = useState(0);

  const [listingType, setListingType] = useState<SellListingKind>(
    listing.listingType
  );
  const [title, setTitle] = useState(listing.title);
  const [description, setDescription] = useState(listing.description);
  const [categoryId, setCategoryId] = useState(listing.categoryId);
  const [collectionAreaId, setCollectionAreaId] = useState(
    listing.collectionAreaId
  );
  const [condition, setCondition] = useState(listing.condition || "Like New");
  const [allowOffers, setAllowOffers] = useState<boolean>(
    Boolean(
      listing.allowOffers &&
        (listing.listingType === "preloved" ||
          listing.listingType === "business")
    )
  );
  const [priceRm, setPriceRm] = useState((listing.priceSen / 100).toFixed(2));
  const [quantity, setQuantity] = useState(String(listing.quantity));
  const [foodMode, setFoodMode] = useState<"ready" | "pre_order">(
    listing.food?.availabilityMode === "pre_order" ? "pre_order" : "ready"
  );

  const [keptPhotos, setKeptPhotos] = useState<EditablePhotoItem[]>(
    listing.photos
  );
  const [newPhotos, setNewPhotos] = useState<
    Array<{ id: string; file: File; previewUrl: string }>
  >([]);
  const [photoError, setPhotoError] = useState<string | null>(null);
  const [pendingKeptRemovalIdx, setPendingKeptRemovalIdx] = useState<
    number | null
  >(null);
  const [adjustingTarget, setAdjustingTarget] =
    useState<AdjustingTarget | null>(null);

  const lockedSet = new Set(listing.lockedVariantIds);

  const initialVariantRows: VariantDraftInput[] = listing.variants.map((v) => ({
    id: v.id,
    optionValues: v.optionValues,
    priceRm: (v.priceSen / 100).toFixed(2),
    quantity: String(v.quantity),
    active: v.active,
    imagePath: v.imagePath ?? null,
    reservedQuantity: v.reservedQuantity,
    isLocked: lockedSet.has(v.id),
  }));

  const initialVariationSetup = extractVariationSetupFromVariants({
    optionGroups: listing.optionGroups,
    variants: initialVariantRows,
    variationPhotoGroup: listing.variationPhotoGroup,
  });

  // Variant state
  const [hasVariants, setHasVariants] = useState(listing.hasVariants);
  const [variationGroups, setVariationGroups] = useState<
    VariationGroupConfig[]
  >(initialVariationSetup.groups);
  const [photoGroupName, setPhotoGroupName] = useState<string | null>(
    initialVariationSetup.photoGroupName
  );
  const [optionPhotoMap, setOptionPhotoMap] = useState<
    Record<string, string | null>
  >(initialVariationSetup.optionPhotoMap);
  const [variants, setVariants] =
    useState<VariantDraftInput[]>(initialVariantRows);

  const isService = listingType === "service";
  const isFood = listingType === "food";
  const isModeratedLocked =
    listing.status === "removed" || listing.status === "banned";
  const supportsVariants = listingType === "business" || listingType === "food";
  const supportsBargaining =
    listingType === "preloved" || listingType === "business";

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
  const maxNewPhotos = Math.max(
    0,
    MAX_LISTING_PHOTOS - keptPhotos.length - newPhotos.length
  );
  const st = statusDisplayText(
    listing.status,
    listing.availableStock,
    isService
  );

  // Aggregate active variant totals & price range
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
  const previewCoverUrl =
    keptPhotos[0]?.url ?? newPhotos[0]?.previewUrl ?? null;

  const [dragPhotoIdx, setDragPhotoIdx] = useState<number | null>(null);
  const [dragOverIdx, setDragOverIdx] = useState<number | null>(null);

  const showSuccessModal =
    state.status === "success" &&
    Boolean(state.message) &&
    submitCount > dismissedCount;

  useEffect(() => {
    if (!showSuccessModal) return;
    function onKeyDown(e: KeyboardEvent) {
      if (e.key === "Escape") {
        setDismissedCount(submitCount);
      }
    }
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [showSuccessModal, submitCount]);

  function reorderPhoto(fromIndex: number, toIndex: number) {
    if (
      fromIndex === toIndex ||
      fromIndex < 0 ||
      toIndex < 0 ||
      fromIndex >= keptPhotos.length ||
      toIndex >= keptPhotos.length
    ) {
      return;
    }
    setKeptPhotos((prev) => {
      const copy = [...prev];
      const [moved] = copy.splice(fromIndex, 1);
      if (moved) copy.splice(toIndex, 0, moved);
      return copy;
    });
  }

  function movePhoto(index: number, delta: number) {
    const nextIdx = index + delta;
    if (nextIdx < 0 || nextIdx >= keptPhotos.length) return;
    reorderPhoto(index, nextIdx);
  }

  function makeCoverPhoto(index: number) {
    if (index <= 0 || index >= keptPhotos.length) return;
    setKeptPhotos((prev) => {
      const copy = [...prev];
      const [moved] = copy.splice(index, 1);
      if (moved) copy.unshift(moved);
      return copy;
    });
  }

  function getAssignedPhotoOptions(photoKey: string): string[] {
    return Object.entries(optionPhotoMap)
      .filter(([, mappedKey]) => mappedKey === photoKey)
      .map(([option]) => option);
  }

  function replacePhotoReference(oldKey: string, newKey: string | null) {
    setOptionPhotoMap((prev) => {
      let changed = false;
      const next: Record<string, string | null> = {};
      for (const [k, v] of Object.entries(prev)) {
        if (v === oldKey) {
          next[k] = newKey;
          changed = true;
        } else {
          next[k] = v;
        }
      }
      return changed ? next : prev;
    });
    setVariants((prev) =>
      prev.map((row) =>
        row.imagePath === oldKey ? { ...row, imagePath: newKey } : row
      )
    );
  }

  function removePhotoConfirmed(index: number) {
    const target = keptPhotos[index];
    setPendingKeptRemovalIdx(null);
    setKeptPhotos((prev) => prev.filter((_, i) => i !== index));
    if (target) replacePhotoReference(target.path, null);
  }

  function removePhoto(index: number) {
    const target = keptPhotos[index];
    if (!target) return;
    if (hasVariants && supportsVariants) {
      const assigned = getAssignedPhotoOptions(target.path);
      if (assigned.length > 0) {
        setPendingKeptRemovalIdx(index);
        return;
      }
    }
    removePhotoConfirmed(index);
  }

  function removeNewPhoto(id: string) {
    setNewPhotos((prev) => prev.filter((p) => p.id !== id));
    replacePhotoReference(id, null);
  }

  async function readFileDataUrl(file: File): Promise<string | null> {
    return new Promise((resolve) => {
      const reader = new FileReader();
      reader.onload = () =>
        resolve(typeof reader.result === "string" ? reader.result : null);
      reader.onerror = () => resolve(null);
      reader.readAsDataURL(file);
    });
  }

  async function handleUploadSharedPhoto(
    file: File
  ): Promise<SharedListingPhotoRef | null> {
    const metaCheck = validateImageFileMeta(file);
    if (!metaCheck.ok) {
      setPhotoError(metaCheck.error);
      return null;
    }
    if (keptPhotos.length + newPhotos.length >= MAX_LISTING_PHOTOS) {
      setPhotoError(`Maximum ${MAX_LISTING_PHOTOS} photos reached.`);
      return null;
    }
    const previewUrl = await readFileDataUrl(file);
    if (!previewUrl) {
      setPhotoError("Failed to read uploaded photo.");
      return null;
    }
    const id = `new-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
    setPhotoError(null);
    setNewPhotos((prev) => {
      if (keptPhotos.length + prev.length >= MAX_LISTING_PHOTOS) return prev;
      return [...prev, { id, file, previewUrl }];
    });
    return {
      key: id,
      url: previewUrl,
      storagePath: null,
    };
  }

  async function handleNewPhotosChange(e: React.ChangeEvent<HTMLInputElement>) {
    const files = Array.from(e.target.files ?? []);
    e.target.value = "";
    if (files.length === 0) return;

    const remaining = Math.max(
      0,
      MAX_LISTING_PHOTOS - keptPhotos.length - newPhotos.length
    );
    if (remaining <= 0) {
      setPhotoError(`Maximum ${MAX_LISTING_PHOTOS} photos allowed.`);
      return;
    }

    for (const file of files.slice(0, remaining)) {
      const check = validateImageFileMeta(file);
      if (!check.ok) {
        setPhotoError(check.error);
        return;
      }
    }

    setPhotoError(null);
    const added: Array<{ id: string; file: File; previewUrl: string }> = [];
    for (const file of files.slice(0, remaining)) {
      const previewUrl = await readFileDataUrl(file);
      if (previewUrl) {
        added.push({
          id: `new-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
          file,
          previewUrl,
        });
      }
    }
    if (added.length > 0) {
      setNewPhotos((prev) => {
        const cap = Math.max(0, MAX_LISTING_PHOTOS - keptPhotos.length);
        return [...prev, ...added].slice(0, cap);
      });
    }
  }

  const sharedPhotos: SharedListingPhotoRef[] = [
    ...keptPhotos.map((p) => ({
      key: p.path,
      url: p.url,
      storagePath: p.path,
    })),
    ...newPhotos.map((p) => ({
      key: p.id,
      url: p.previewUrl,
      storagePath: null,
    })),
  ];

  const serializedOptionGroups = variationGroups
    .map((g) => g.name.trim())
    .filter((name) => name.length > 0);

  const isAreaLocked = isFood && Boolean(listing.foodScheduleLocked);

  return (
    <>
      {/* Compact 4-Tile Status Summary Strip (matching R11-B / DESIGN.md) */}
      <div className="mb-4 grid grid-cols-2 gap-3 sm:grid-cols-4">
        <div className="rounded-[16px] border border-[#E2E0EB] bg-white px-4 py-3 shadow-[0_2px_8px_rgba(20,18,26,0.03)]">
          <p className="text-[11px] font-semibold uppercase tracking-[0.06em] text-[#6B6779]">
            Current Status
          </p>
          <span
            className={`mt-1.5 inline-flex items-center gap-1.5 rounded-full px-2.5 py-0.5 text-xs font-semibold ${st.cls}`}
          >
            <span className={`h-1.5 w-1.5 rounded-full ${st.dot}`} />
            {st.label}
          </span>
        </div>

        <div className="rounded-[16px] border border-[#E2E0EB] bg-white px-4 py-3 shadow-[0_2px_8px_rgba(20,18,26,0.03)]">
          <p className="text-[11px] font-semibold uppercase tracking-[0.06em] text-[#6B6779]">
            Available Stock
          </p>
          <p className="tabular-price mt-1 text-lg font-bold text-[#14121A]">
            {isService ? "Service" : listing.availableStock}
          </p>
        </div>

        <div className="rounded-[16px] border border-[#E2E0EB] bg-white px-4 py-3 shadow-[0_2px_8px_rgba(20,18,26,0.03)]">
          <p className="text-[11px] font-semibold uppercase tracking-[0.06em] text-[#6B6779]">
            Reserved Units
          </p>
          <p className="tabular-price mt-1 text-lg font-bold text-[#4E2A84]">
            {isService ? "—" : listing.reservedQuantity}
          </p>
        </div>

        <div className="rounded-[16px] border border-[#E2E0EB] bg-white px-4 py-3 shadow-[0_2px_8px_rgba(20,18,26,0.03)]">
          <p className="text-[11px] font-semibold uppercase tracking-[0.06em] text-[#6B6779]">
            Public Page
          </p>
          {listing.status === "published" ? (
            <Link
              href={`/listings/${encodeURIComponent(listing.id)}`}
              className="mt-1.5 inline-flex items-center gap-1 text-xs font-semibold text-[#4E2A84] hover:underline"
            >
              <span>View Live</span>
              <ExternalLink className="h-3.5 w-3.5" aria-hidden="true" />
            </Link>
          ) : (
            <p className="mt-1.5 text-xs font-medium text-[#6B6779]">
              Not public
            </p>
          )}
        </div>
      </div>

      {isModeratedLocked ? (
        <div
          role="alert"
          className="mb-4 flex items-start gap-3 rounded-2xl border border-[#FECDCA] bg-[#FEF2F2] px-4 py-3.5 text-sm text-[#B42318]"
        >
          <ShieldAlert className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
          <div>
            <p className="font-semibold">
              This listing was removed by campus moderation
            </p>
            <p className="mt-0.5 text-xs text-[#912018]">
              Moderated listings cannot be modified or republished. Contact
              campus support if you believe this was in error.
            </p>
          </div>
        </div>
      ) : null}

      <div className="grid grid-cols-1 gap-5 lg:grid-cols-[minmax(0,1fr)_316px] lg:items-start">
        <form
          onSubmit={(event) =>
            submit(event, (fd) => {
              fd.delete("photos");
              for (const p of newPhotos) {
                fd.append("photos", p.file);
              }
              fd.set(
                "newPhotoKeysJson",
                JSON.stringify(newPhotos.map((p) => p.id))
              );
              fd.set(
                "hasVariants",
                hasVariants && supportsVariants ? "on" : ""
              );
              fd.set("variationPhotoGroup", photoGroupName ?? "");
              fd.set(
                "optionGroupsJson",
                JSON.stringify(serializedOptionGroups)
              );
              fd.set("variantsJson", JSON.stringify(variants));
              fd.set("categoryId", effectiveCategoryId);
              setSubmitCount((c) => c + 1);
            })
          }
          className="space-y-4"
        >
          {/* Enter saves with the current status instead of activating Archive or Restore. */}
          <button type="submit" hidden disabled={pending} />
          <input type="hidden" name="listingId" value={listing.id} />
          <input
            type="hidden"
            name="expectedUpdatedAt"
            value={listing.updatedAt}
          />
          <input
            type="hidden"
            name="keptPhotoPaths"
            value={JSON.stringify(keptPhotos.map((p) => p.path))}
          />
          <input
            type="hidden"
            name="newPhotoKeysJson"
            value={JSON.stringify(newPhotos.map((p) => p.id))}
          />
          <input
            type="hidden"
            name="variationPhotoGroup"
            value={photoGroupName ?? ""}
          />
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
                Listing Type &amp; Basics
              </legend>
              <input type="hidden" name="listingType" value={listingType} />

              <div className="mt-3 grid grid-cols-1 gap-2.5 sm:grid-cols-2 xl:grid-cols-4">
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
                  htmlFor="edit-title"
                  className="block text-[13.5px] font-semibold text-[#14121A]"
                >
                  Listing Title <span className="text-[#B42318]">*</span>
                </label>
                <input
                  id="edit-title"
                  name="title"
                  type="text"
                  required
                  value={title}
                  onChange={(e) => setTitle(e.target.value)}
                  placeholder="Enter a clear, descriptive listing title"
                  className={INPUT_CLASS}
                />
              </div>

              <div>
                <label
                  htmlFor="edit-categoryId"
                  className="block text-[13.5px] font-semibold text-[#14121A]"
                >
                  Category <span className="text-[#B42318]">*</span>
                </label>
                <select
                  id="edit-categoryId"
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
                  htmlFor="edit-collectionAreaId"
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
                {isAreaLocked ? (
                  <input
                    type="hidden"
                    name="collectionAreaId"
                    value={collectionAreaId}
                  />
                ) : null}
                <select
                  id="edit-collectionAreaId"
                  name={isAreaLocked ? undefined : "collectionAreaId"}
                  required={!isService}
                  disabled={isAreaLocked}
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
                    htmlFor="edit-condition"
                    className="block text-[13.5px] font-semibold text-[#14121A]"
                  >
                    Item Condition <span className="text-[#B42318]">*</span>
                  </label>
                  <select
                    id="edit-condition"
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
                <label
                  htmlFor="edit-description"
                  className="block text-[13.5px] font-semibold text-[#14121A]"
                >
                  Description <span className="text-[#B42318]">*</span>
                </label>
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
                  id="edit-description"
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
                  Between 20 and 3,000 characters required.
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
              Update RM pricing, available quantity, and variations.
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
                      htmlFor="edit-priceRm"
                      className="block text-[13.5px] font-semibold text-[#14121A]"
                    >
                      Price (RM) <span className="text-[#B42318]">*</span>
                    </label>
                    <div className="relative mt-1.5">
                      <span className="pointer-events-none absolute top-1/2 left-3.5 -translate-y-1/2 text-xs font-bold text-[#6B6779]">
                        RM
                      </span>
                      <input
                        id="edit-priceRm"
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
                          ? `RM ${(parsedPrice.sen / 100).toFixed(2)}`
                          : parsedPrice.error}
                      </p>
                    ) : null}
                  </div>

                  {!isService ? (
                    <div>
                      <label
                        htmlFor="edit-quantity"
                        className="block text-[13.5px] font-semibold text-[#14121A]"
                      >
                        Total Quantity
                      </label>
                      <input
                        id="edit-quantity"
                        name="quantity"
                        type="number"
                        min={listing.reservedQuantity}
                        max={999}
                        value={quantity}
                        onChange={(e) => setQuantity(e.target.value)}
                        className={`${INPUT_CLASS} tabular-price font-bold`}
                      />
                      <p className="mt-1 text-xs text-[#6B6779]">
                        {listing.reservedQuantity > 0
                          ? `Min ${listing.reservedQuantity} (reserved)`
                          : "Set 0 for Out of Stock"}
                      </p>
                    </div>
                  ) : (
                    <input type="hidden" name="quantity" value="1" />
                  )}
                </>
              )}

              {isFood ? (
                <FoodAvailabilityFields
                  initial={listing.food}
                  locked={listing.foodScheduleLocked}
                  typeLocked={Boolean(
                    listing.publishedAt &&
                      listing.food?.availabilityMode === "pre_order"
                  )}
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
                    canEditToggle={listing.lockedVariantIds.length === 0}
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
                  Listing Photos ({keptPhotos.length + newPhotos.length}/
                  {MAX_LISTING_PHOTOS})
                </h2>
                <p className="mt-0.5 text-xs text-[#6B6779]">
                  The first photo is your cover. Drag to reorder, set cover, or
                  click Adjust to reframe any photo.
                </p>
              </div>
              {maxNewPhotos > 0 ? (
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
              id="edit-photos"
              name="photos"
              type="file"
              accept="image/jpeg,image/png,image/webp"
              multiple
              onChange={handleNewPhotosChange}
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

            {pendingKeptRemovalIdx !== null &&
            keptPhotos[pendingKeptRemovalIdx] ? (
              <div className="mt-3 flex flex-wrap items-center justify-between gap-2 rounded-xl border border-[#F5D0A9] bg-[#FEF3E6] px-3.5 py-2.5 text-xs text-[#93370D]">
                <div className="flex items-start gap-2">
                  <AlertTriangle
                    className="mt-0.5 h-4 w-4 shrink-0 text-[#B54708]"
                    aria-hidden="true"
                  />
                  <span>
                    Photo #{pendingKeptRemovalIdx + 1} is assigned to variation
                    option{" "}
                    <strong>
                      {getAssignedPhotoOptions(
                        keptPhotos[pendingKeptRemovalIdx]!.path
                      ).join(", ")}
                    </strong>
                    . Removing it will clear those variation photos.
                  </span>
                </div>
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    onClick={() => setPendingKeptRemovalIdx(null)}
                    className="cursor-pointer rounded-lg border border-[#F5D0A9] bg-white px-2.5 py-1 text-xs font-semibold text-[#93370D] hover:bg-[#FEF3E6]"
                  >
                    Keep Photo
                  </button>
                  <button
                    type="button"
                    onClick={() => removePhotoConfirmed(pendingKeptRemovalIdx)}
                    className="cursor-pointer rounded-lg bg-[#B42318] px-2.5 py-1 text-xs font-semibold text-white hover:bg-[#991B1B]"
                  >
                    Remove Photo
                  </button>
                </div>
              </div>
            ) : null}

            {keptPhotos.length > 0 || newPhotos.length > 0 ? (
              <div className="mt-4 grid grid-cols-2 gap-3 sm:grid-cols-3">
                {keptPhotos.map((photo, idx) => (
                  <div
                    key={photo.path}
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
                      <Image
                        src={photo.url}
                        alt={`Listing photo ${idx + 1}`}
                        fill
                        sizes="(max-width: 640px) 50vw, 220px"
                        className="object-cover select-none"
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
                        onClick={() =>
                          setAdjustingTarget({
                            source: "kept",
                            index: idx,
                            path: photo.path,
                            url: photo.url,
                          })
                        }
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
                            disabled={idx === keptPhotos.length - 1}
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

                {newPhotos.map((photo, idx) => (
                  <div
                    key={photo.id}
                    className="overflow-hidden rounded-2xl border border-[#4E2A84]/35 bg-white shadow-[0_1px_4px_rgba(20,18,26,0.04)]"
                  >
                    <div className="relative aspect-[1/0.94] w-full bg-[#F3F1F7]">
                      {/* eslint-disable-next-line @next/next/no-img-element */}
                      <img
                        src={photo.previewUrl}
                        alt={`New photo ${idx + 1}`}
                        className="h-full w-full object-cover"
                      />
                      <span className="absolute top-2 left-2 rounded-full bg-[#EDE5F6] px-2.5 py-0.5 text-[10px] font-bold uppercase tracking-wide text-[#4E2A84]">
                        New
                      </span>
                    </div>
                    <div className="flex items-center gap-1.5 border-t border-[#F0EEF3] p-2">
                      <button
                        type="button"
                        onClick={() =>
                          setAdjustingTarget({
                            source: "new",
                            id: photo.id,
                            url: photo.previewUrl,
                            mimeType: photo.file.type || "image/jpeg",
                          })
                        }
                        className="bu-press flex flex-1 cursor-pointer items-center justify-center gap-1.5 rounded-lg border border-[#E2E0EB] bg-[#FAF9FC] py-1.5 text-xs font-semibold text-[#4E2A84] transition-colors hover:border-[#4E2A84] hover:bg-white"
                      >
                        <Crop className="h-3.5 w-3.5" aria-hidden="true" />
                        <span>Adjust</span>
                      </button>
                      <button
                        type="button"
                        onClick={() => removeNewPhoto(photo.id)}
                        aria-label="Remove new photo"
                        className="flex h-7 w-7 cursor-pointer items-center justify-center rounded-lg border border-[#E2E0EB] bg-white text-[#6B6779] hover:border-[#FECDCA] hover:bg-[#FEF2F2] hover:text-[#B42318]"
                      >
                        <Trash2 className="h-3.5 w-3.5" />
                      </button>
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
              </button>
            )}

            {maxNewPhotos === 0 ? (
              <p className="mt-3 text-xs font-medium text-[#6B6779]">
                Maximum of {MAX_LISTING_PHOTOS} photos reached. Remove an
                existing photo to upload a replacement.
              </p>
            ) : null}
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
                  defaultChecked={listing.rulesAcknowledged}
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
          <div className="sticky bottom-3 z-20 flex flex-wrap items-center justify-between gap-3 rounded-[18px] border border-[#E2E0EB] bg-white/95 px-4 py-3 shadow-[0_8px_24px_rgba(20,18,26,0.08)] backdrop-blur-md">
            <div className="flex flex-wrap items-center gap-2">
              {listing.status === "archived" ? (
                <button
                  type="submit"
                  name="intent"
                  value="draft"
                  disabled={pending || isModeratedLocked}
                  className="bu-press inline-flex h-10 cursor-pointer items-center gap-1.5 rounded-xl border border-[#E2E0EB] bg-white px-3.5 text-xs font-semibold text-[#14121A] hover:border-[#4E2A84] hover:text-[#4E2A84] disabled:opacity-50"
                >
                  <RotateCcw className="h-3.5 w-3.5" aria-hidden="true" />
                  <span>Restore to Draft</span>
                </button>
              ) : (
                <button
                  type="submit"
                  name="intent"
                  value="archived"
                  disabled={pending || isModeratedLocked}
                  className="bu-press inline-flex h-10 cursor-pointer items-center gap-1.5 rounded-xl border border-[#E2E0EB] bg-white px-3.5 text-xs font-semibold text-[#4A4656] hover:border-[#B42318]/40 hover:text-[#B42318] disabled:opacity-50"
                >
                  <Archive className="h-3.5 w-3.5" aria-hidden="true" />
                  <span>Archive</span>
                </button>
              )}

              <DeleteListingButton
                listingId={listing.id}
                listingTitle={listing.title}
                variant="button"
                redirectTo="/seller/listings"
              />
            </div>

            <div className="flex flex-wrap items-center gap-2">
              <button
                type="submit"
                name="intent"
                value="draft"
                disabled={pending || isModeratedLocked}
                className="bu-press inline-flex h-10 cursor-pointer items-center gap-1.5 rounded-xl border border-[#E2E0EB] bg-white px-4 text-sm font-semibold text-[#14121A] hover:border-[#4E2A84] hover:text-[#4E2A84] disabled:opacity-55"
              >
                <FileText className="h-4 w-4" aria-hidden="true" />
                <span>{pending ? "Saving..." : "Save as Draft"}</span>
              </button>

              <button
                type="submit"
                name="intent"
                value="published"
                disabled={pending || isModeratedLocked}
                className="bu-press inline-flex h-10 cursor-pointer items-center gap-1.5 rounded-xl bg-[#4E2A84] px-5 text-sm font-semibold text-white shadow-[0_2px_8px_rgba(78,42,132,0.25)] hover:bg-[#381C63] disabled:opacity-55"
              >
                <Send className="h-4 w-4" aria-hidden="true" />
                <span>
                  {pending
                    ? "Saving..."
                    : listing.status === "published"
                      ? "Save Changes"
                      : "Save & Publish"}
                </span>
              </button>
            </div>
          </div>
        </form>

        {/* Clean Focused Live Card Preview (Right Column) */}
        <ListingCardPreview
          coverUrl={previewCoverUrl}
          title={title}
          listingType={listingType}
          categoryName={previewCategoryName}
          priceSen={previewPriceSen}
          hasPriceRange={previewHasPriceRange}
          isPreOrder={isFood && foodMode === "pre_order"}
          isSoldOut={
            !isService &&
            (hasVariants && supportsVariants
              ? activeVariantTotal === 0
              : Number.parseInt(quantity || "0", 10) === 0)
          }
          sellerDisplayName={sellerDisplayName}
        />
      </div>

      {/* Storefront-Style Canvas Image Adjustment Dialog */}
      <StorefrontImageAdjustDialog
        open={Boolean(adjustingTarget)}
        kind="listing"
        sourceUrl={adjustingTarget?.url ?? null}
        sourceMimeType={
          adjustingTarget?.source === "new"
            ? adjustingTarget.mimeType
            : "image/jpeg"
        }
        isReAdjustingSaved={adjustingTarget?.source === "kept"}
        onCancel={() => setAdjustingTarget(null)}
        onApply={({ file, previewUrl }) => {
          if (!adjustingTarget) return;
          if (adjustingTarget.source === "new") {
            setNewPhotos((prev) =>
              prev.map((p) =>
                p.id === adjustingTarget.id ? { ...p, file, previewUrl } : p
              )
            );
          } else {
            const newId = `new-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
            setKeptPhotos((prev) =>
              prev.filter((_, i) => i !== adjustingTarget.index)
            );
            setNewPhotos((prev) => [...prev, { id: newId, file, previewUrl }]);
            replacePhotoReference(adjustingTarget.path, newId);
          }
          setAdjustingTarget(null);
        }}
      />

      {/* Edit Listing Success Confirmation Modal */}
      {showSuccessModal ? (
        <div
          role="dialog"
          aria-modal="true"
          aria-labelledby="edit-success-title"
          className="fixed inset-0 z-50 flex items-center justify-center bg-[#14121A]/55 p-4 backdrop-blur-[2px]"
          onClick={() => setDismissedCount(submitCount)}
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
                    id="edit-success-title"
                    className="text-base font-bold text-[#14121A]"
                  >
                    Listing Updated!
                  </h2>
                  <p className="mt-0.5 text-xs text-[#6B6779]">
                    {state.message}
                  </p>
                </div>
              </div>
              <button
                type="button"
                onClick={() => setDismissedCount(submitCount)}
                aria-label="Close confirmation"
                className="cursor-pointer rounded-lg p-1 text-[#6B6779] hover:bg-[#F0EEF3]"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            <div className="mt-5 flex flex-wrap justify-end gap-2.5">
              <button
                type="button"
                onClick={() => setDismissedCount(submitCount)}
                className="bu-press cursor-pointer rounded-xl border border-[#E2E0EB] bg-white px-3.5 py-2 text-xs font-semibold text-[#14121A] hover:border-[#4E2A84] hover:text-[#4E2A84]"
              >
                Continue Editing
              </button>
              <Link
                href="/seller/listings"
                className="bu-press inline-flex items-center gap-1.5 rounded-xl bg-[#4E2A84] px-4 py-2 text-xs font-semibold text-white hover:bg-[#381C63]"
              >
                <span>Back to Listings</span>
                <ArrowRight className="h-3.5 w-3.5" />
              </Link>
            </div>
          </div>
        </div>
      ) : null}
    </>
  );
}
