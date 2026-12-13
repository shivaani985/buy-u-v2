"use client";

import { useState, useTransition } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import {
  AlertCircle,
  ArrowRight,
  CalendarClock,
  Check,
  Loader2,
  MapPin,
  Minus,
  Plus,
  RefreshCw,
  ShieldCheck,
  ShoppingBag,
  ShoppingCart,
  Trash2,
} from "lucide-react";
import {
  removeCartItemAction,
  reconfirmFoodScheduleAction,
  updateCartItemQuantityAction,
} from "@/app/cart/actions";
import { cartHasPhysicalItems, type CartItemView, type CartSummary } from "@/lib/buyer/cart";
import { formatFoodDate } from "@/lib/food";
import { formatSenToRm } from "@/lib/format";
import { formatServiceModeLabel } from "@/lib/orders/service-attachments";

interface CartClientProps {
  summary: CartSummary;
}

interface RowFeedback {
  type: "error" | "info" | "success";
  message: string;
  retryQuantity?: number;
}

function getInitials(name: string): string {
  const [first, second] = name.trim().split(/\s+/).filter(Boolean);
  if (!first) return "BU";
  if (!second) return first.slice(0, 2).toUpperCase();
  return `${first.charAt(0)}${second.charAt(0)}`.toUpperCase();
}

// UI: CART HANDOVER NOTICE & CHECKOUT BUTTON — Buyer shopping cart (/cart)
export function CartClient({ summary }: CartClientProps) {
  const router = useRouter();
  const [isNavigating, startNavTransition] = useTransition();
  const [busyIds, setBusyIds] = useState<Record<string, boolean>>({});
  const [removingUnavailable, setRemovingUnavailable] = useState(false);
  const [confirmRemoveId, setConfirmRemoveId] = useState<string | null>(null);
  const [draftQuantities, setDraftQuantities] = useState<
    Record<string, string>
  >({});
  const [rowFeedback, setRowFeedback] = useState<Record<string, RowFeedback>>(
    {}
  );
  // All valid items are auto-ticked by default; track only explicitly unticked item IDs
  const [deselectedIds, setDeselectedIds] = useState<Record<string, boolean>>(
    {}
  );

  const isItemSelected = (item: CartItemView) =>
    item.isValid && !deselectedIds[item.id];

  function toggleItemSelection(item: CartItemView) {
    if (!item.isValid) return;
    setDeselectedIds((prev) => ({
      ...prev,
      [item.id]: !prev[item.id],
    }));
  }

  function toggleShopSelection(items: CartItemView[]) {
    const validItems = items.filter((it) => it.isValid);
    if (validItems.length === 0) return;
    const allSelected = validItems.every((it) => !deselectedIds[it.id]);
    setDeselectedIds((prev) => {
      const next = { ...prev };
      for (const it of validItems) {
        if (allSelected) {
          next[it.id] = true;
        } else {
          delete next[it.id];
        }
      }
      return next;
    });
  }

  const allValidItems = summary.groups.flatMap((g) =>
    g.items.filter((it) => it.isValid)
  );
  const allUnavailableEntries = summary.groups.flatMap((g) =>
    g.items
      .filter((it) => !it.isValid)
      .map((item) => ({ item, sellerName: g.sellerName }))
  );
  const activeGroups = summary.groups
    .map((g) => ({ ...g, validItems: g.items.filter((it) => it.isValid) }))
    .filter((g) => g.validItems.length > 0);

  const allAvailableSelected =
    allValidItems.length > 0 &&
    allValidItems.every((it) => !deselectedIds[it.id]);
  const someAvailableSelected =
    allValidItems.some((it) => !deselectedIds[it.id]) && !allAvailableSelected;

  function toggleSelectAllAvailable() {
    if (allValidItems.length === 0) return;
    setDeselectedIds((prev) => {
      const next = { ...prev };
      for (const it of allValidItems) {
        if (allAvailableSelected) {
          next[it.id] = true;
        } else {
          delete next[it.id];
        }
      }
      return next;
    });
  }

  const selectedItems = allValidItems.filter(isItemSelected);
  const selectedItemIds = selectedItems.map((it) => it.id);
  const selectedSellerCount = activeGroups.filter((g) =>
    g.validItems.some(isItemSelected)
  ).length;
  const selectedQuantity = selectedItems.reduce(
    (sum, it) => sum + it.quantity,
    0
  );
  const selectedSubtotalSen = selectedItems.reduce(
    (sum, it) => sum + it.lineSubtotalSen,
    0
  );
  // Always pass exact selected cart item IDs for new UI checkouts
  const checkoutHref = `/checkout?items=${encodeURIComponent(
    [...selectedItemIds].sort().join(",")
  )}`;

  function setBusy(id: string, busy: boolean) {
    setBusyIds((prev) => ({ ...prev, [id]: busy }));
  }

  function clearDraft(id: string) {
    setDraftQuantities((prev) => {
      if (!(id in prev)) return prev;
      const next = { ...prev };
      delete next[id];
      return next;
    });
  }

  async function handleQuantityChange(
    item: CartItemView,
    nextQuantity: number
  ) {
    if (busyIds[item.id]) return;

    if (!Number.isInteger(nextQuantity) || nextQuantity < 1) {
      setRowFeedback((prev) => ({
        ...prev,
        [item.id]: {
          type: "error",
          message: "Enter a whole number of at least 1.",
        },
      }));
      clearDraft(item.id);
      return;
    }

    if (nextQuantity === item.quantity && item.isValid) {
      clearDraft(item.id);
      return;
    }

    setBusy(item.id, true);
    setConfirmRemoveId(null);
    setRowFeedback((prev) => {
      const next = { ...prev };
      delete next[item.id];
      return next;
    });

    try {
      const result = await updateCartItemQuantityAction({
        cartItemId: item.id,
        quantity: nextQuantity,
        expectedUnitPriceSen: item.unitPriceSen,
      });

      clearDraft(item.id);

      if (!result.ok) {
        setRowFeedback((prev) => ({
          ...prev,
          [item.id]: {
            type: "error",
            message: result.error || "Could not update quantity.",
            retryQuantity: nextQuantity,
          },
        }));
      } else {
        setRowFeedback((prev) => ({
          ...prev,
          [item.id]: {
            type: result.priceChanged ? "info" : "success",
            message: result.message || `Updated quantity to ${nextQuantity}.`,
          },
        }));
      }

      startNavTransition(() => {
        router.refresh();
      });
    } catch {
      setRowFeedback((prev) => ({
        ...prev,
        [item.id]: {
          type: "error",
          message: "Network error while updating quantity. Please retry.",
          retryQuantity: nextQuantity,
        },
      }));
    } finally {
      setBusy(item.id, false);
    }
  }

  async function handleRemove(item: CartItemView) {
    if (busyIds[item.id]) return;

    setBusy(item.id, true);
    setRowFeedback((prev) => {
      const next = { ...prev };
      delete next[item.id];
      return next;
    });

    try {
      const result = await removeCartItemAction(item.id);
      if (!result.ok) {
        setRowFeedback((prev) => ({
          ...prev,
          [item.id]: {
            type: "error",
            message: result.error || "Could not remove this item.",
          },
        }));
      } else {
        setConfirmRemoveId(null);
      }

      startNavTransition(() => {
        router.refresh();
      });
    } catch {
      setRowFeedback((prev) => ({
        ...prev,
        [item.id]: {
          type: "error",
          message: "Network error while removing item. Please retry.",
        },
      }));
    } finally {
      setBusy(item.id, false);
    }
  }

  async function handleRemoveAllUnavailable() {
    if (removingUnavailable || allUnavailableEntries.length === 0) return;
    setRemovingUnavailable(true);
    try {
      await Promise.all(
        allUnavailableEntries.map(({ item }) => removeCartItemAction(item.id))
      );
      startNavTransition(() => {
        router.refresh();
      });
    } finally {
      setRemovingUnavailable(false);
    }
  }

  function commitDirectInput(item: CartItemView) {
    const raw = draftQuantities[item.id];
    if (raw === undefined) return;
    const trimmed = raw.trim();
    if (!/^\d+$/.test(trimmed)) {
      setRowFeedback((prev) => ({
        ...prev,
        [item.id]: {
          type: "error",
          message: "Enter a valid whole number quantity.",
        },
      }));
      clearDraft(item.id);
      return;
    }
    const parsed = Number.parseInt(trimmed, 10);
    void handleQuantityChange(item, parsed);
  }

  // Empty cart state
  if (summary.totalRowCount === 0) {
    return (
      <section className="rounded-[20px] border border-[#E2E0EB] bg-white px-6 py-14 text-center shadow-[0_2px_8px_rgba(20,18,26,0.04)]">
        <div className="mx-auto flex h-14 w-14 items-center justify-center rounded-2xl bg-[#F7F4FC] text-[#4E2A84]">
          <ShoppingCart className="h-6 w-6" aria-hidden="true" />
        </div>
        <h2 className="mt-4 text-[18px] font-bold text-[#14121A]">
          Your shopping cart is empty
        </h2>
        <p className="mx-auto mt-1.5 max-w-md text-[13.5px] text-[#6B6779]">
          Browse pre-loved items, student business goods, campus food, and
          student services from verified UMSKAL sellers.
        </p>
        <div className="mt-6 flex flex-wrap items-center justify-center gap-3">
          <Link
            href="/marketplace"
            className="bu-press inline-flex h-10 items-center gap-2 rounded-xl bg-[#4E2A84] px-5 text-[13.5px] font-semibold text-white shadow-[0_3px_10px_rgba(78,42,132,0.22)] transition-colors hover:bg-[#381C63]"
          >
            <ShoppingBag className="h-4 w-4" aria-hidden="true" />
            <span>Browse Marketplace</span>
          </Link>
        </div>
      </section>
    );
  }

  return (
    <div className="grid grid-cols-1 gap-5 lg:grid-cols-12 lg:items-start lg:gap-6">
      {/* Left column (~67%): Campus Handover Notice + Selection Toolbar + Active Seller Cards + Separate Unavailable Card */}
      <div className="space-y-4 lg:col-span-8">
        {cartHasPhysicalItems(summary) ? (
          <div
            role="note"
            aria-label="Campus handover notice"
            className="flex items-start gap-3.5 rounded-[16px] border border-[#F5D66B] bg-[#FFFBEA] px-4 py-3 text-xs leading-relaxed text-[#3D3520] sm:items-center sm:px-5 sm:text-[13px]"
          >
            <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-[#FDE68A] text-[#4E2A84]">
              <MapPin className="h-4 w-4" aria-hidden="true" />
            </span>
            <span
              aria-hidden="true"
              className="hidden h-10 w-px shrink-0 bg-[#EAD074] sm:inline-block"
            />
            <div className="min-w-0">
              <p className="text-[13.5px] font-bold text-[#4E2A84]">
                Campus handover only
              </p>
              <p className="mt-0.5 text-[12.5px] text-[#3D3520]">
                Physical items must be collected within UMSKAL. Shipping and
                courier delivery are not supported. Arrange collection with your
                seller at a safe campus location.
              </p>
            </div>
          </div>
        ) : null}

        {/* Compact Selection & Quick-Clean Toolbar */}
        <div className="flex flex-wrap items-center justify-between gap-3 rounded-[16px] border border-[#E2E0EB] bg-white px-4 py-3 shadow-[0_1px_4px_rgba(20,18,26,0.03)] sm:px-5">
          <label className="inline-flex cursor-pointer items-center gap-2.5 text-[13.5px] font-semibold text-[#14121A]">
            <input
              type="checkbox"
              checked={allAvailableSelected}
              ref={(el) => {
                if (el) el.indeterminate = someAvailableSelected;
              }}
              disabled={allValidItems.length === 0}
              onChange={toggleSelectAllAvailable}
              className="h-4 w-4 cursor-pointer rounded border-[#CFCBD9] accent-[#4E2A84] disabled:cursor-not-allowed disabled:opacity-40"
            />
            <span>
              Select all available ({allValidItems.length})
            </span>
          </label>

          {allUnavailableEntries.length > 0 ? (
            <button
              type="button"
              disabled={removingUnavailable}
              onClick={() => void handleRemoveAllUnavailable()}
              className="inline-flex cursor-pointer items-center gap-1.5 text-[12.5px] font-semibold text-[#B42318] transition-colors hover:text-[#8E1B12] hover:underline disabled:opacity-50"
            >
              {removingUnavailable ? (
                <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden="true" />
              ) : null}
              <span>
                Remove unavailable ({allUnavailableEntries.length})
              </span>
            </button>
          ) : null}
        </div>

        {/* Active Seller Group Cards */}
        {activeGroups.map((group) => {
          const groupSelectedItems = group.validItems.filter(isItemSelected);
          const allGroupSelected =
            group.validItems.length > 0 &&
            groupSelectedItems.length === group.validItems.length;
          const someGroupSelected =
            groupSelectedItems.length > 0 && !allGroupSelected;
          const groupSelectedSubtotalSen = groupSelectedItems.reduce(
            (sum, it) => sum + it.lineSubtotalSen,
            0
          );

          return (
            <section
              key={group.sellerId}
              aria-label={`Items from ${group.sellerName}`}
              className="overflow-hidden rounded-[20px] border border-[#E2E0EB] bg-white shadow-[0_2px_8px_rgba(20,18,26,0.04)]"
            >
              {/* Seller Group Header */}
              <div className="flex flex-wrap items-center justify-between gap-3 border-b border-[#F0EEF3] px-4 py-3.5 sm:px-5">
                <div className="flex min-w-0 items-center gap-3">
                  <input
                    type="checkbox"
                    checked={allGroupSelected}
                    ref={(el) => {
                      if (el) el.indeterminate = someGroupSelected;
                    }}
                    onChange={() => toggleShopSelection(group.validItems)}
                    aria-label={`Select all items from ${group.sellerName}`}
                    className="h-4 w-4 shrink-0 cursor-pointer rounded border-[#CFCBD9] accent-[#4E2A84]"
                  />
                  {group.sellerLogoUrl ? (
                    // eslint-disable-next-line @next/next/no-img-element
                    <img
                      src={group.sellerLogoUrl}
                      alt={group.sellerName}
                      className="h-9 w-9 shrink-0 rounded-full border border-[#E2E0EB] object-cover"
                    />
                  ) : (
                    <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-[#EDE5F6] text-[12px] font-bold text-[#4E2A84]">
                      {getInitials(group.sellerName)}
                    </div>
                  )}

                  <div className="flex min-w-0 flex-wrap items-center gap-x-2 gap-y-1">
                    <h2 className="truncate text-[14.5px] font-bold text-[#14121A]">
                      {group.sellerName}
                    </h2>
                    <span className="inline-flex items-center gap-1 rounded-full bg-[#EDFAF9] px-2.5 py-0.5 text-[11px] font-semibold text-[#006A6D]">
                      <ShieldCheck className="h-3 w-3" aria-hidden="true" />
                      <span>{group.sellerBadge}</span>
                    </span>
                  </div>
                </div>

                <p className="tabular-price text-[13.5px] font-medium text-[#6B6779]">
                  Subtotal:{" "}
                  <strong className="font-bold text-[#4E2A84]">
                    {formatSenToRm(groupSelectedSubtotalSen)}
                  </strong>
                </p>
              </div>

              {/* Active Item Rows */}
              <ul className="divide-y divide-[#F0EEF3]">
                {group.validItems.map((item) => {
                  const isBusy = Boolean(busyIds[item.id]);
                  const feedback = rowFeedback[item.id];
                  const isConfirmingRemove = confirmRemoveId === item.id;
                  const inputValue =
                    draftQuantities[item.id] ?? String(item.quantity);
                  const canDecrease = !isBusy && item.quantity > 1;
                  const canIncrease =
                    !isBusy && item.quantity < item.availableStock;

                  return (
                    <li key={item.id} className="bg-white p-4 sm:px-5 sm:py-4">
                      <div className="flex flex-col gap-3.5 sm:flex-row sm:items-center sm:justify-between">
                        {/* Left: Checkbox + Thumbnail + Product Info */}
                        <div className="flex min-w-0 flex-1 items-start gap-3">
                          <input
                            type="checkbox"
                            checked={isItemSelected(item)}
                            onChange={() => toggleItemSelection(item)}
                            aria-label={`Select ${item.title} for checkout`}
                            className="mt-6 h-4 w-4 shrink-0 cursor-pointer rounded border-[#CFCBD9] accent-[#4E2A84]"
                          />
                          <div className="relative h-[68px] w-[68px] shrink-0 overflow-hidden rounded-xl border border-[#ECEAF2] bg-[#F7F7F9]">
                            {item.imageUrl ? (
                              // eslint-disable-next-line @next/next/no-img-element
                              <img
                                src={item.imageUrl}
                                alt={item.title}
                                className="h-full w-full object-contain p-1"
                              />
                            ) : (
                              <div className="flex h-full w-full items-center justify-center text-[11px] font-medium text-[#7A7589]">
                                No Photo
                              </div>
                            )}
                          </div>

                          <div className="min-w-0 flex-1">
                            <div className="flex flex-wrap items-center gap-1.5">
                              <Link
                                href={`/listings/${item.listingId}`}
                                className="line-clamp-2 text-[14px] font-semibold text-[#14121A] transition-colors hover:text-[#4E2A84]"
                              >
                                {item.title}
                              </Link>
                              {item.variantLabel ? (
                                <span className="inline-flex items-center rounded-md bg-[#F0EEF3] px-2 py-0.5 text-[11px] font-medium text-[#4A4656]">
                                  {item.variantLabel}
                                </span>
                              ) : null}
                              {item.isService ? (
                                <span className="inline-flex items-center rounded-full bg-[#EDE5F6] px-2 py-0.5 text-[11px] font-semibold text-[#4E2A84]">
                                  Service
                                </span>
                              ) : null}
                            </div>

                            <div className="mt-1 flex flex-wrap items-center gap-x-2 gap-y-0.5 text-[12px] text-[#6B6779]">
                              {item.isService && item.serviceMode ? (
                                <span className="font-medium text-[#4E2A84]">
                                  {formatServiceModeLabel(item.serviceMode)}
                                </span>
                              ) : null}
                              {item.campusArea ? (
                                <span className="inline-flex items-center gap-1">
                                  <MapPin
                                    className="h-3 w-3 shrink-0 text-[#008285]"
                                    aria-hidden="true"
                                  />
                                  <span>{item.campusArea}</span>
                                </span>
                              ) : null}
                              {item.condition ? (
                                <span>· {item.condition}</span>
                              ) : null}
                              <span className="font-medium text-[#008285]">
                                ·{" "}
                                {item.isService
                                  ? "Available"
                                  : `${item.availableStock} available`}
                              </span>
                            </div>

                            {item.availabilityMode === "pre_order" &&
                            item.pickupWindowStart &&
                            item.pickupWindowEnd ? (
                              <p className="mt-1.5 inline-flex flex-wrap items-center gap-1.5 rounded-lg border border-[#D4E6FA] bg-[#F7FBFF] px-2.5 py-1 text-[11.5px] font-medium text-[#14538A]">
                                <CalendarClock
                                  className="h-3.5 w-3.5 shrink-0"
                                  aria-hidden="true"
                                />
                                <span>
                                  Collect {formatFoodDate(item.pickupWindowStart)}{" "}
                                  – {formatFoodDate(item.pickupWindowEnd)}
                                  {item.preorderCloseAt
                                    ? ` · Order by ${formatFoodDate(item.preorderCloseAt)}`
                                    : ""}
                                </span>
                              </p>
                            ) : null}
                          </div>
                        </div>

                        {/* Right: Quantity Stepper + Line Total + Remove */}
                        <div className="flex items-center justify-between gap-3 border-t border-[#F0EEF3] pt-3 sm:shrink-0 sm:border-t-0 sm:pt-0">
                          <div className="inline-flex h-9 items-center rounded-xl border border-[#E2E0EB] bg-white">
                            <button
                              type="button"
                              disabled={!canDecrease}
                              onClick={() =>
                                void handleQuantityChange(
                                  item,
                                  item.quantity - 1
                                )
                              }
                              aria-label={`Decrease quantity for ${item.title}`}
                              className="flex h-8 w-8 cursor-pointer items-center justify-center text-[#14121A] transition hover:text-[#4E2A84] disabled:cursor-not-allowed disabled:opacity-35"
                            >
                              <Minus className="h-3.5 w-3.5" aria-hidden="true" />
                            </button>

                            <input
                              type="text"
                              inputMode="numeric"
                              pattern="[0-9]*"
                              aria-label={`Quantity for ${item.title}`}
                              disabled={isBusy}
                              value={inputValue}
                              onChange={(e) =>
                                setDraftQuantities((prev) => ({
                                  ...prev,
                                  [item.id]: e.target.value,
                                }))
                              }
                              onBlur={() => commitDirectInput(item)}
                              onKeyDown={(e) => {
                                if (e.key === "Enter") {
                                  e.preventDefault();
                                  commitDirectInput(item);
                                } else if (e.key === "Escape") {
                                  clearDraft(item.id);
                                }
                              }}
                              className="tabular-price h-8 w-10 border-x border-[#F0EEF3] bg-transparent text-center text-[13.5px] font-semibold text-[#14121A] focus:outline-none focus:ring-2 focus:ring-inset focus:ring-[#4E2A84] disabled:opacity-50"
                            />

                            <button
                              type="button"
                              disabled={!canIncrease}
                              onClick={() =>
                                void handleQuantityChange(
                                  item,
                                  item.quantity + 1
                                )
                              }
                              aria-label={`Increase quantity for ${item.title}`}
                              className="flex h-8 w-8 cursor-pointer items-center justify-center text-[#14121A] transition hover:text-[#4E2A84] disabled:cursor-not-allowed disabled:opacity-35"
                            >
                              <Plus className="h-3.5 w-3.5" aria-hidden="true" />
                            </button>
                          </div>

                          <div className="min-w-[5rem] text-right">
                            <p className="tabular-price text-[14.5px] font-bold text-[#14121A]">
                              {formatSenToRm(item.lineSubtotalSen)}
                            </p>
                            {item.quantity > 1 && item.unitPriceSen > 0 ? (
                              <p className="tabular-price text-[11px] text-[#7A7589]">
                                {formatSenToRm(item.unitPriceSen)} each
                              </p>
                            ) : null}
                          </div>

                          <div className="flex items-center">
                            {isBusy ? (
                              <Loader2
                                className="h-4 w-4 animate-spin text-[#6B6779]"
                                aria-label="Updating item"
                              />
                            ) : isConfirmingRemove ? (
                              <div className="inline-flex items-center gap-1.5 rounded-lg border border-[#F9C6C2] bg-[#FEF2F2] px-2 py-1 text-[11.5px]">
                                <button
                                  type="button"
                                  onClick={() => void handleRemove(item)}
                                  className="cursor-pointer font-bold text-[#B42318] hover:underline"
                                >
                                  Remove
                                </button>
                                <span className="text-[#D5D0E0]">|</span>
                                <button
                                  type="button"
                                  onClick={() => setConfirmRemoveId(null)}
                                  className="cursor-pointer font-medium text-[#4A4656] hover:text-[#14121A]"
                                >
                                  Cancel
                                </button>
                              </div>
                            ) : (
                              <button
                                type="button"
                                onClick={() => setConfirmRemoveId(item.id)}
                                aria-label={`Remove ${item.title}`}
                                title="Remove item"
                                className="flex h-8 w-8 cursor-pointer items-center justify-center rounded-lg text-[#7A7589] transition-colors hover:bg-[#FEF2F2] hover:text-[#B42318]"
                              >
                                <Trash2 className="h-4 w-4" aria-hidden="true" />
                              </button>
                            )}
                          </div>
                        </div>
                      </div>

                      {/* Row-level feedback (errors, retry, price update notice) */}
                      {feedback ? (
                        <div
                          role={feedback.type === "error" ? "alert" : "status"}
                          className={`mt-3 flex flex-wrap items-center justify-between gap-2 rounded-xl border px-3 py-2 text-[12px] font-semibold ${
                            feedback.type === "error"
                              ? "border-[#F9C6C2] bg-[#FEF2F2] text-[#B42318]"
                              : feedback.type === "info"
                                ? "border-[#D4E6FA] bg-[#F7FBFF] text-[#14538A]"
                                : "border-[#B8E3E4] bg-[#EDFAF9] text-[#006A6D]"
                          }`}
                        >
                          <span className="inline-flex items-center gap-1.5">
                            {feedback.type === "error" ? (
                              <AlertCircle
                                className="h-3.5 w-3.5 shrink-0"
                                aria-hidden="true"
                              />
                            ) : (
                              <Check
                                className="h-3.5 w-3.5 shrink-0"
                                aria-hidden="true"
                              />
                            )}
                            <span>{feedback.message}</span>
                          </span>

                          {feedback.type === "error" &&
                          typeof feedback.retryQuantity === "number" ? (
                            <button
                              type="button"
                              onClick={() =>
                                void handleQuantityChange(
                                  item,
                                  feedback.retryQuantity!
                                )
                              }
                              className="inline-flex cursor-pointer items-center gap-1 font-bold text-[#4E2A84] underline underline-offset-2 hover:text-[#381C63]"
                            >
                              <RefreshCw
                                className="h-3 w-3"
                                aria-hidden="true"
                              />
                              <span>Retry</span>
                            </button>
                          ) : null}
                        </div>
                      ) : null}
                    </li>
                  );
                })}
              </ul>
            </section>
          );
        })}

        {/* Separate Unavailable / Needs Attention Card (Concept A) */}
        {allUnavailableEntries.length > 0 ? (
          <section
            aria-labelledby="unavailable-cart-heading"
            className="overflow-hidden rounded-[20px] border border-[#F5C6C2] bg-[#FFFBFB] shadow-[0_2px_8px_rgba(180,35,24,0.04)]"
          >
            <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[#F8DAD7] bg-[#FEF2F2]/80 px-4 py-3 sm:px-5">
              <div className="flex items-center gap-2 text-[13.5px] font-bold text-[#B42318]">
                <AlertCircle className="h-4 w-4 shrink-0" aria-hidden="true" />
                <h2 id="unavailable-cart-heading">
                  Unavailable / Needs Attention ({allUnavailableEntries.length})
                </h2>
              </div>
              <p className="text-[12px] text-[#8E1B12]">
                Excluded from checkout until fixed or removed
              </p>
            </div>

            <ul className="divide-y divide-[#F8E4E2]">
              {allUnavailableEntries.map(({ item, sellerName }) => {
                const isBusy = Boolean(busyIds[item.id]);
                const feedback = rowFeedback[item.id];
                return (
                  <li key={item.id} className="p-4 sm:px-5 sm:py-4">
                    <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
                      <div className="flex min-w-0 flex-1 items-start gap-3">
                        <div className="relative h-16 w-16 shrink-0 overflow-hidden rounded-xl border border-[#F1DFDD] bg-white">
                          {item.imageUrl ? (
                            // eslint-disable-next-line @next/next/no-img-element
                            <img
                              src={item.imageUrl}
                              alt={item.title}
                              className="h-full w-full object-contain p-1 opacity-60"
                            />
                          ) : (
                            <div className="flex h-full w-full items-center justify-center text-[11px] font-medium text-[#7A7589]">
                              No Photo
                            </div>
                          )}
                        </div>

                        <div className="min-w-0 flex-1">
                          {item.issueCode !== "listing_unavailable" ? (
                            <Link
                              href={`/listings/${item.listingId}`}
                              className="line-clamp-1 text-[14px] font-semibold text-[#4A4656] transition-colors hover:text-[#4E2A84]"
                            >
                              {item.title}
                            </Link>
                          ) : (
                            <p className="line-clamp-1 text-[14px] font-semibold text-[#6B6779]">
                              {item.title}
                            </p>
                          )}

                          <p className="mt-0.5 text-[12px] text-[#6B6779]">
                            {item.variantLabel ? `${item.variantLabel} · ` : ""}
                            {sellerName}
                            {item.campusArea ? ` · ${item.campusArea}` : ""}
                          </p>

                          <div className="mt-1.5 flex flex-wrap items-center gap-2">
                            <span className="inline-flex items-center rounded-full border border-[#F5C6C2] bg-[#FEF2F2] px-2.5 py-0.5 text-[11px] font-semibold text-[#B42318]">
                              {item.issueMessage || "Unavailable"}
                            </span>

                            {item.availabilityMode === "pre_order" &&
                            item.pickupWindowStart &&
                            item.pickupWindowEnd ? (
                              <span className="text-[11.5px] text-[#6B6779]">
                                Collect {formatFoodDate(item.pickupWindowStart)}{" "}
                                – {formatFoodDate(item.pickupWindowEnd)}
                              </span>
                            ) : null}
                          </div>
                        </div>
                      </div>

                      <div className="flex flex-wrap items-center justify-end gap-2.5 sm:shrink-0">
                        {item.unitPriceSen > 0 ? (
                          <span className="tabular-price text-[13.5px] font-medium text-[#9A95A8] line-through">
                            {formatSenToRm(item.unitPriceSen * item.quantity)}
                          </span>
                        ) : null}

                        {item.issueCode === "food_schedule_changed" ? (
                          <button
                            type="button"
                            disabled={isNavigating}
                            onClick={() =>
                              startNavTransition(async () => {
                                await reconfirmFoodScheduleAction(
                                  item.id,
                                  item.foodScheduleToConfirm
                                );
                                router.refresh();
                              })
                            }
                            className="bu-press inline-flex h-8 cursor-pointer items-center rounded-xl bg-[#4E2A84] px-3 text-[12px] font-semibold text-white hover:bg-[#381C63] disabled:opacity-50"
                          >
                            Confirm schedule
                          </button>
                        ) : null}

                        {item.canAdjustToMax && item.availableStock > 0 ? (
                          <button
                            type="button"
                            disabled={isBusy}
                            onClick={() =>
                              void handleQuantityChange(
                                item,
                                item.availableStock
                              )
                            }
                            className="bu-press inline-flex h-8 cursor-pointer items-center rounded-xl border border-[#4E2A84]/40 bg-white px-3 text-[12px] font-semibold text-[#4E2A84] hover:border-[#4E2A84] hover:bg-[#F7F4FC] disabled:opacity-50"
                          >
                            Adjust to {item.availableStock}
                          </button>
                        ) : null}

                        <button
                          type="button"
                          disabled={isBusy}
                          onClick={() => void handleRemove(item)}
                          className="bu-press inline-flex h-8 cursor-pointer items-center gap-1 rounded-xl border border-[#E2E0EB] bg-white px-3 text-[12px] font-semibold text-[#4A4656] transition-colors hover:border-[#B42318] hover:text-[#B42318] disabled:opacity-50"
                        >
                          {isBusy ? (
                            <Loader2
                              className="h-3.5 w-3.5 animate-spin"
                              aria-hidden="true"
                            />
                          ) : null}
                          <span>Remove</span>
                        </button>
                      </div>
                    </div>

                    {feedback ? (
                      <p
                        role="alert"
                        className="mt-2.5 flex items-center gap-1.5 rounded-xl border border-[#F9C6C2] bg-[#FEF2F2] px-3 py-2 text-[12px] font-semibold text-[#B42318]"
                      >
                        <AlertCircle
                          className="h-3.5 w-3.5 shrink-0"
                          aria-hidden="true"
                        />
                        <span>{feedback.message}</span>
                      </p>
                    ) : null}
                  </li>
                );
              })}
            </ul>
          </section>
        ) : null}
      </div>

      {/* Right column (~33%): Sticky Order Summary Card */}
      <aside
        aria-label="Order summary"
        className="rounded-[20px] border border-[#E2E0EB] bg-white p-5 shadow-[0_2px_8px_rgba(20,18,26,0.04)] lg:sticky lg:top-20 lg:col-span-4 sm:p-6"
      >
        <div className="flex items-center justify-between gap-2">
          <h2 className="text-[16px] font-bold text-[#14121A]">
            Order Summary
          </h2>
          {isNavigating ? (
            <span className="inline-flex items-center gap-1 text-[12px] font-medium text-[#6B6779]">
              <Loader2 className="h-3 w-3 animate-spin" aria-hidden="true" />
              <span>Syncing</span>
            </span>
          ) : null}
        </div>

        <dl className="mt-4 space-y-2.5 border-y border-[#F0EEF3] py-4 text-[13.5px]">
          <div className="flex items-center justify-between gap-2">
            <dt className="text-[#6B6779]">Selected sellers</dt>
            <dd className="tabular-price font-semibold text-[#14121A]">
              {selectedSellerCount}
            </dd>
          </div>
          <div className="flex items-center justify-between gap-2">
            <dt className="text-[#6B6779]">Selected items</dt>
            <dd className="tabular-price font-semibold text-[#14121A]">
              {selectedQuantity}
            </dd>
          </div>
          <div className="flex items-baseline justify-between gap-2 border-t border-[#F0EEF3] pt-3">
            <dt className="text-[14px] font-bold text-[#14121A]">Subtotal</dt>
            <dd className="tabular-price text-[24px] font-bold leading-none tracking-[-0.02em] text-[#4E2A84]">
              {formatSenToRm(selectedSubtotalSen)}
            </dd>
          </div>
        </dl>

        <div className="mt-5 space-y-2.5">
          {selectedQuantity > 0 ? (
            <Link
              href={checkoutHref}
              className="bu-press flex h-11 w-full items-center justify-center gap-2 rounded-xl bg-[#4E2A84] px-5 text-[14px] font-semibold text-white shadow-[0_3px_10px_rgba(78,42,132,0.22)] transition-colors hover:bg-[#381C63]"
            >
              <span>Proceed to Checkout</span>
              <ArrowRight className="h-4 w-4" aria-hidden="true" />
            </Link>
          ) : (
            <button
              type="button"
              disabled
              aria-disabled="true"
              className="flex h-11 w-full cursor-not-allowed items-center justify-center gap-2 rounded-xl bg-[#C9C4D6] px-5 text-[13.5px] font-semibold text-white"
            >
              <span>
                {summary.validQuantity === 0
                  ? "Resolve Cart Issues to Checkout"
                  : "Select Items to Checkout"}
              </span>
            </button>
          )}

          <Link
            href="/marketplace"
            className="bu-press flex h-10 w-full items-center justify-center gap-1.5 rounded-xl border border-[#E2E0EB] bg-white px-4 text-[13.5px] font-semibold text-[#14121A] transition-colors hover:border-[#4E2A84] hover:text-[#4E2A84]"
          >
            <span>Continue Shopping</span>
          </Link>

          <p className="pt-1 text-[12px] leading-relaxed text-[#6B6779]">
            FPX checkout fee and campus collection details are confirmed on the
            next step. Stock is checked live.
          </p>
        </div>
      </aside>
    </div>
  );
}
