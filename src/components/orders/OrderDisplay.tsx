import { formatFoodDate } from "@/lib/food";
import Link from "next/link";
import { ArrowLeft, Package, RotateCcw } from "lucide-react";
import type { ReactNode } from "react";
import { formatCurrencySen, formatSenToRm } from "@/lib/format";
import { formatMytDateTime } from "@/lib/financials/policy";
import type { OrderStatusBadge } from "@/lib/orders/lifecycle";
import type { ItemRepurchaseState } from "@/lib/reviews/presentation";
import { ListingImage } from "@/components/shared/ListingImage";

export const orderButton =
  "inline-flex min-h-10 cursor-pointer items-center justify-center gap-1.5 rounded-xl border border-[#CFCBD9] bg-white px-3.5 py-2 text-xs font-bold text-[#14121A] transition-colors hover:border-[#4E2A84] hover:text-[#4E2A84] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#4E2A84] disabled:cursor-not-allowed disabled:opacity-50 sm:text-sm press-feedback";
export const orderPrimary =
  "inline-flex min-h-10 cursor-pointer items-center justify-center gap-1.5 rounded-xl bg-[#4E2A84] px-4 py-2 text-xs font-bold text-white shadow-[0_2px_6px_rgba(78,42,132,0.2)] transition-colors hover:bg-[#3A1E66] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#4E2A84] disabled:cursor-not-allowed disabled:opacity-50 sm:text-sm press-feedback";
export const orderPanel =
  "min-w-0 overflow-hidden rounded-2xl border border-[#E6E3EE] bg-white shadow-[0_1px_4px_rgba(20,18,26,0.03)]";

export interface OrderDisplayItem {
  id: string;
  title: string;
  variantLabel: string | null;
  quantity: number;
  unitSen: number;
  imageUrl: string | null;
  pickupWindowStart?: string | null;
  pickupWindowEnd?: string | null;
  preorderCloseAt?: string | null;
  isService: boolean;
  repurchase?: ItemRepurchaseState;
}

export function OrderBadge({ badge }: { badge: OrderStatusBadge }) {
  return (
    <span
      className={`inline-flex items-center rounded-full border px-2.5 py-0.5 text-xs font-bold ${badge.toneClass}`}
    >
      {badge.label}
    </span>
  );
}

export function OrderItems({ items, compact = false, itemAction }: {
  items: OrderDisplayItem[]; compact?: boolean; itemAction?: (item: OrderDisplayItem) => React.ReactNode;
}) {
  return (
    <ul className="divide-y divide-[#ECEAF3]">
      {items.map((item) => (
        <li key={item.id} className="flex min-w-0 items-center gap-3.5 py-3.5">
          <div
            className={`shrink-0 overflow-hidden rounded-xl border border-[#E2E0EB] bg-[#F7F7F9] p-1 ${
              compact ? "size-14 sm:size-16" : "size-16"
            }`}
          >
            <ListingImage
              src={item.imageUrl}
              alt={item.title}
              fit="contain"
              fallback={
                <span className="grid size-full place-items-center text-[#6B6779]">
                  <Package className="size-5" aria-hidden="true" />
                </span>
              }
            />
          </div>
          <div className="min-w-0 flex-1">
            <div className="flex flex-wrap items-center gap-1.5">
              <p className="break-words text-sm font-extrabold text-[#14121A]">
                {item.title}
              </p>
              {item.isService ? (
                <span className="inline-block rounded-md bg-[#EDFAF9] px-1.5 py-0.5 text-[10.5px] font-bold text-[#008386]">
                  Service
                </span>
              ) : null}
            </div>
            {item.variantLabel && (
              <span className="mt-1 inline-block break-words rounded-md bg-[#F4F1FA] px-2 py-0.5 text-[11px] font-bold text-[#4E2A84]">
                {item.variantLabel}
              </span>
            )}
            <p className="tabular-nums mt-1 text-xs font-medium text-[#6E6A7C]">
              {item.quantity} &times; {formatSenToRm(item.unitSen)}
            </p>
            {!compact && item.repurchase ? (
              <div className="mt-2 flex flex-wrap items-center gap-2">
                {item.repurchase.href ? (
                  <Link
                    href={item.repurchase.href}
                    className="inline-flex min-h-8 cursor-pointer items-center gap-1.5 rounded-lg border border-[#4E2A84]/30 bg-[#F6F2FC] px-2.5 py-1 text-xs font-bold text-[#4E2A84] transition-colors hover:border-[#4E2A84] hover:bg-[#4E2A84] hover:text-white"
                  >
                    <RotateCcw className="h-3 w-3" aria-hidden="true" />
                    <span>{item.repurchase.buttonLabel}</span>
                  </Link>
                ) : (
                  <span
                    aria-disabled="true"
                    className="inline-flex min-h-8 cursor-not-allowed items-center rounded-lg border border-[#E6E3EE] bg-[#F5F4F8] px-2.5 py-1 text-xs font-bold text-[#858094]"
                  >
                    {item.repurchase.buttonLabel}
                  </span>
                )}
                {item.repurchase.reason ? (
                  <span className="text-[11px] text-[#6E6A7C]">
                    {item.repurchase.reason}
                  </span>
                ) : null}
              </div>
            ) : null}
            {item.preorderCloseAt && item.pickupWindowStart && item.pickupWindowEnd && (
              <div className="mt-1 text-xs text-ink-secondary">
                <p>Pre-order cutoff {formatFoodDate(item.preorderCloseAt)}</p>
                <p>Collect {formatFoodDate(item.pickupWindowStart)} – {formatFoodDate(item.pickupWindowEnd)}</p>
              </div>
            )}
            {itemAction && <div className="mt-1">{itemAction(item)}</div>}
          </div>
          <span className="tabular-price shrink-0 text-sm font-extrabold text-[#14121A]">
            {formatSenToRm(item.quantity * item.unitSen)}
          </span>
        </li>
      ))}
    </ul>
  );
}

export function OrderDetailsLayout({
  back,
  backLabel,
  code,
  name,
  sellerLogoUrl,
  date,
  badge,
  actions,
  topSlot,
  children,
  aside,
}: {
  back: string;
  backLabel: string;
  code: string;
  name: string;
  sellerLogoUrl?: string | null;
  date: string;
  badge: OrderStatusBadge;
  actions?: ReactNode;
  topSlot?: ReactNode;
  children: ReactNode;
  aside?: ReactNode;
}) {
  const initials =
    name
      .split(" ")
      .filter(Boolean)
      .map((w) => w[0])
      .join("")
      .slice(0, 2)
      .toUpperCase() || "BU";

  return (
    <div className="min-h-[calc(100vh-4rem)] bg-[#F7F7F9]">
      <div className="mx-auto w-full max-w-[1320px] px-4 py-6 sm:px-6 lg:px-10">
        <Link
          href={back}
          className="inline-flex items-center gap-1.5 text-xs font-semibold text-[#6B6779] transition hover:text-[#4E2A84]"
        >
          <ArrowLeft className="h-3.5 w-3.5" aria-hidden="true" />
          <span>{backLabel}</span>
        </Link>

        <header className="mt-2 mb-6 flex flex-wrap items-end justify-between gap-4">
          <div className="min-w-0">
            <div className="flex flex-wrap items-center gap-2.5">
              <h1 className="break-words text-2xl font-extrabold tracking-[-0.02em] text-[#14121A] sm:text-3xl">
                Order{" "}
                <span className="font-mono text-[#4E2A84]">#{code}</span>
              </h1>
              <OrderBadge badge={badge} />
            </div>
            <div className="mt-2 flex flex-wrap items-center gap-2 text-xs text-[#6B6779] sm:text-sm">
              {sellerLogoUrl ? (
                // eslint-disable-next-line @next/next/no-img-element
                <img
                  src={sellerLogoUrl}
                  alt={name}
                  className="h-5 w-5 shrink-0 rounded-full border border-[#E2E0EB] bg-white object-cover"
                />
              ) : (
                <span className="flex h-5 w-5 shrink-0 items-center justify-center rounded-full bg-[#EFEBF7] text-[9px] font-extrabold text-[#4E2A84]">
                  {initials}
                </span>
              )}
              <span className="font-semibold text-[#14121A]">{name}</span>
              <span aria-hidden="true">&middot;</span>
              <span>{formatMytDateTime(date)}</span>
            </div>
          </div>

          {actions ? (
            <div className="flex flex-wrap items-center gap-2">{actions}</div>
          ) : null}
        </header>

        {topSlot ? <div className="mb-6">{topSlot}</div> : null}

        <div
          className={
            aside
              ? "grid grid-cols-1 gap-6 lg:grid-cols-12 lg:items-start lg:gap-7"
              : "max-w-3xl"
          }
        >
          <div className={`min-w-0 space-y-5 ${aside ? "lg:col-span-8" : ""}`}>
            {children}
          </div>
          {aside ? (
            <aside className="min-w-0 space-y-5 lg:sticky lg:top-20 lg:col-span-4">
              {aside}
            </aside>
          ) : null}
        </div>
      </div>
    </div>
  );
}

export function OrderSection({ title, children }: { title: string; children: ReactNode }) {
  return (
    <section className="min-w-0 overflow-hidden rounded-2xl border border-[#E2E0EB] bg-white p-5">
      <h2 className="mb-3 text-base font-bold text-[#14121A]">
        {title}
      </h2>
      {children}
    </section>
  );
}

export function OrderAmounts({
  subtotal,
  discount = 0,
  fpxFee,
  total,
  totalLabel = "Order amount",
}: {
  subtotal: number;
  discount?: number;
  fpxFee: number;
  total: number;
  totalLabel?: string;
}) {
  return (
    <dl className="space-y-2 text-sm text-[#3E3B4B]">
      <div className="flex justify-between gap-3">
        <dt>Item subtotal</dt>
        <dd className="tabular-price font-semibold">{formatCurrencySen(subtotal)}</dd>
      </div>
      {discount > 0 && (
        <div className="flex justify-between gap-3 text-[#008386]">
          <dt className="min-w-0 font-medium">Rewards Coupon</dt>
          <dd className="tabular-price shrink-0 whitespace-nowrap font-bold">- {formatCurrencySen(discount)}</dd>
        </div>
      )}
      {fpxFee > 0 && (
        <div className="flex justify-between gap-3">
          <dt>FPX fee</dt>
          <dd className="tabular-price font-semibold">{formatCurrencySen(fpxFee)}</dd>
        </div>
      )}
      <div className="flex justify-between gap-3 border-t border-[#ECEAF2] pt-2.5 font-extrabold text-[#14121A]">
        <dt>{totalLabel}</dt>
        <dd className="tabular-price text-base text-[#4E2A84]">{formatCurrencySen(total)}</dd>
      </div>
    </dl>
  );
}
