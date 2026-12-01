"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import {
  AlertCircle,
  CheckCircle2,
  ExternalLink,
  Eye,
  Flag,
  Package,
  Search,
  X,
} from "lucide-react";
import { adminModerateListingAction } from "@/app/marketplace-actions";
import { AdminConfirmDialog } from "@/components/admin/AdminConfirmDialog";
import { AdminPaginationBar } from "@/components/admin/AdminPaginationBar";
import {
  AdminEmptyState,
  AdminPageHeader,
  AdminStatusBadge,
  AdminUnavailableState,
} from "@/components/admin/ui/AdminPrimitives";
import type {
  AdminListingModerationItem,
  AdminListingsPageData,
} from "@/lib/admin/route-data";
import { formatMytDateTime } from "@/lib/financials/policy";
import { formatCurrencySen } from "@/lib/format";

export function AdminListingsClient({ data }: { data: AdminListingsPageData }) {
  const router = useRouter();
  const searchParams = useSearchParams();
  const { slice, typeFilter, counts } = data;

  const [query, setQuery] = useState(slice.q);
  const [busy, setBusy] = useState(false);
  const [feedback, setFeedback] = useState<{ type: "ok" | "err"; text: string } | null>(null);
  const [inspected, setInspected] = useState<AdminListingModerationItem | null>(null);
  const [activePhotoIdx, setActivePhotoIdx] = useState(0);
  const [pendingModeration, setPendingModeration] = useState<AdminListingModerationItem | null>(
    null
  );

  // Close quick-inspect drawer on Escape (when confirmation dialog isn't open)
  useEffect(() => {
    if (!inspected || pendingModeration) return;
    function onKeyDown(e: KeyboardEvent) {
      if (e.key === "Escape") setInspected(null);
    }
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [inspected, pendingModeration]);

  function openInspect(item: AdminListingModerationItem) {
    setInspected(item);
    setActivePhotoIdx(0);
  }

  function pushParams(updates: Record<string, string | null>) {
    const next = new URLSearchParams(searchParams.toString());
    for (const [k, v] of Object.entries(updates)) {
      if (!v || v === "all" || (k === "listingsPage" && v === "1")) {
        next.delete(k);
      } else {
        next.set(k, v);
      }
    }
    const qs = next.toString();
    router.push(qs ? `/admin/listings?${qs}` : "/admin/listings", { scroll: false });
  }

  async function handleConfirmModeration(reason: string) {
    if (!pendingModeration || busy) return;
    const target = pendingModeration;
    const hide = target.status !== "hidden";
    setBusy(true);
    setFeedback(null);
    try {
      const res = await adminModerateListingAction({
        listingId: target.id,
        hide,
        reason,
      });
      setFeedback({ type: res.ok ? "ok" : "err", text: res.message });
      if (res.ok) {
        setPendingModeration(null);
        if (inspected?.id === target.id) {
          setInspected({
            ...target,
            status: hide ? "hidden" : "published",
          });
        }
        router.refresh();
      }
    } finally {
      setBusy(false);
    }
  }

  const hasFilters = Boolean(slice.q || slice.status !== "all" || typeFilter !== "all");

  return (
    <div className="space-y-5">
      {/* Header + Compact Clickable Summary Pills */}
      <AdminPageHeader
        title="Listings"
        subtitle="Inspect commercial marketplace listings and hide or restore items that require moderation."
        actions={
          <div className="flex flex-wrap items-center gap-2">
            {[
              { label: "Total", value: counts.total, statusKey: "all" },
              { label: "Published", value: counts.published, statusKey: "published" },
              { label: "Hidden", value: counts.hidden, statusKey: "hidden" },
              { label: "Sold Out", value: counts.soldOut, statusKey: "sold_out" },
              ...(counts.reported > 0
                ? [{ label: "Reported", value: counts.reported, statusKey: "reported" }]
                : []),
            ].map((pill) => {
              const active = slice.status === pill.statusKey && typeFilter === "all";
              return (
                <button
                  key={pill.label}
                  type="button"
                  onClick={() =>
                    pushParams({
                      listingsStatus: pill.statusKey,
                      listingsType: "all",
                      listingsPage: "1",
                    })
                  }
                  className={`flex flex-col items-center rounded-xl border px-3 py-1.5 text-center transition-colors ${
                    active
                      ? "border-[#4E2A84] bg-[#F5F1FB] text-[#381C63]"
                      : "border-[#E2E0EB] bg-white text-[#14121A] hover:border-[#4E2A84]/50"
                  }`}
                >
                  <span className="tabular-nums text-[14px] font-bold leading-tight">
                    {pill.value}
                  </span>
                  <span className="text-[10.5px] font-medium text-[#6B6779]">{pill.label}</span>
                </button>
              );
            })}
          </div>
        }
      />

      {feedback ? (
        <div
          role={feedback.type === "err" ? "alert" : "status"}
          className={`flex items-center gap-2 rounded-xl border px-3.5 py-2.5 text-xs font-bold ${
            feedback.type === "ok"
              ? "border-[#A7E0D5] bg-[#EDFAF7] text-[#006B6E]"
              : "border-[#F9C6C2] bg-[#FEF2F2] text-[#B42318]"
          }`}
        >
          {feedback.type === "ok" ? (
            <CheckCircle2 className="h-4 w-4 shrink-0" aria-hidden="true" />
          ) : (
            <AlertCircle className="h-4 w-4 shrink-0" aria-hidden="true" />
          )}
          <span>{feedback.text}</span>
        </div>
      ) : null}

      {/* Unified Filter Bar */}
      <form
        onSubmit={(e) => {
          e.preventDefault();
          pushParams({ listingsQ: query.trim() || null, listingsPage: "1" });
        }}
        className="flex flex-wrap items-center gap-2.5 rounded-2xl border border-[#E2E0EB] bg-white p-3.5 shadow-[0_1px_2px_rgba(20,18,26,0.02)]"
      >
        <div className="relative min-w-[220px] flex-1">
          <Search
            className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-[#8B869B]"
            aria-hidden="true"
          />
          <input
            type="search"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Search listings by title, seller, category, or ref..."
            aria-label="Search listings"
            className="h-9 w-full rounded-xl border border-[#E2DFEC] bg-[#FAF9FC] pl-9 pr-3 text-[13px] text-[#14121A] transition-colors focus:border-[#4E2A84] focus:bg-white focus:outline-none"
          />
        </div>

        <select
          aria-label="Filter listings by type"
          value={typeFilter}
          onChange={(e) => pushParams({ listingsType: e.target.value, listingsPage: "1" })}
          className="h-9 rounded-xl border border-[#E2DFEC] bg-white px-3 text-[13px] font-medium text-[#14121A] focus:border-[#4E2A84] focus:outline-none"
        >
          <option value="all">All types</option>
          <option value="business">Student Business</option>
          <option value="pre_loved">Pre-loved</option>
          <option value="service">Services</option>
        </select>

        <select
          aria-label="Filter listings by status"
          value={slice.status}
          onChange={(e) => pushParams({ listingsStatus: e.target.value, listingsPage: "1" })}
          className="h-9 rounded-xl border border-[#E2DFEC] bg-white px-3 text-[13px] font-medium text-[#14121A] focus:border-[#4E2A84] focus:outline-none"
        >
          <option value="all">All statuses</option>
          <option value="published">Published</option>
          <option value="hidden">Hidden</option>
          <option value="draft">Draft</option>
          <option value="archived">Archived</option>
          <option value="sold_out">Sold out</option>
          <option value="reported">Reported ({counts.reported})</option>
        </select>

        <button
          type="submit"
          className="h-9 rounded-xl bg-[#4E2A84] px-4 text-[13px] font-semibold text-white transition-colors hover:bg-[#381C63]"
        >
          Search
        </button>

        {hasFilters ? (
          <button
            type="button"
            onClick={() => {
              setQuery("");
              router.push("/admin/listings", { scroll: false });
            }}
            className="h-9 rounded-xl border border-[#E2DFEC] px-3 text-[12.5px] font-semibold text-[#6B6779] hover:border-[#4E2A84] hover:text-[#4E2A84]"
          >
            Reset
          </button>
        ) : null}
      </form>

      {/* Main Listings Table */}
      {slice.error ? (
        <AdminUnavailableState message={slice.error} />
      ) : slice.items.length === 0 ? (
        <div className="rounded-2xl border border-[#E2E0EB] bg-white p-6">
          <AdminEmptyState
            title="No listings match the current filter"
            description="Try clearing your search query or switching the type and status filters."
          />
        </div>
      ) : (
        <div className="overflow-hidden rounded-[18px] border border-[#E2E0EB] bg-white shadow-[0_1px_3px_rgba(20,18,26,0.03)]">
          <div className="overflow-x-auto">
            <table className="w-full min-w-[760px] text-left text-[13px]">
              <thead className="border-b border-[#ECEAF3] bg-[#FAF9FC] text-[11.5px] font-semibold text-[#6B6779]">
                <tr>
                  <th className="px-4 py-3">Listing</th>
                  <th className="px-4 py-3">Seller</th>
                  <th className="px-4 py-3">Type</th>
                  <th className="px-4 py-3">Price &amp; Stock</th>
                  <th className="px-4 py-3">Status</th>
                  <th className="px-4 py-3 text-right">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#F0EEF3]">
                {slice.items.map((item) => {
                  const isHidden = item.status === "hidden";
                  return (
                    <tr
                      key={item.id}
                      className={`transition-colors duration-100 hover:bg-[#FAF9FC] ${
                        inspected?.id === item.id ? "bg-[#F5F1FB]/70" : ""
                      }`}
                    >
                      <td className="px-4 py-3">
                        <div className="flex items-center gap-3">
                          <button
                            type="button"
                            onClick={() => openInspect(item)}
                            aria-label={`Quick inspect ${item.title}`}
                            className="group relative h-11 w-11 shrink-0 overflow-hidden rounded-xl border border-[#E2E0EB] bg-[#F5F4F8] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#4E2A84]"
                          >
                            {item.thumbnailUrl ? (
                              // eslint-disable-next-line @next/next/no-img-element
                              <img
                                src={item.thumbnailUrl}
                                alt=""
                                className="h-full w-full object-cover transition-transform duration-150 group-hover:scale-105"
                              />
                            ) : (
                              <span className="flex h-full w-full items-center justify-center text-[#8B869B]">
                                <Package className="h-4.5 w-4.5" aria-hidden="true" />
                              </span>
                            )}
                          </button>
                          <div className="min-w-0">
                            <div className="flex flex-wrap items-center gap-1.5">
                              <button
                                type="button"
                                onClick={() => openInspect(item)}
                                className="max-w-[240px] truncate text-left font-semibold text-[#14121A] hover:text-[#4E2A84] hover:underline"
                              >
                                {item.title}
                              </button>
                              {item.openReportCount > 0 ? (
                                <span className="inline-flex items-center gap-1 rounded-full bg-[#FEF2F2] px-2 py-0.5 text-[10.5px] font-bold text-[#B42318]">
                                  <Flag className="h-2.5 w-2.5" aria-hidden="true" />
                                  {item.openReportCount} report{item.openReportCount === 1 ? "" : "s"}
                                </span>
                              ) : null}
                            </div>
                            <p className="mt-0.5 text-[11.5px] text-[#6B6779]">
                              <span className="font-mono">{item.shortRef}</span> ·{" "}
                              {item.categoryName}
                            </p>
                          </div>
                        </div>
                      </td>

                      <td className="px-4 py-3 font-medium text-[#4A4656]">{item.sellerName}</td>

                      <td className="px-4 py-3">
                        <AdminStatusBadge
                          status={item.kind}
                          tone={
                            item.kind === "business"
                              ? "purple"
                              : item.kind === "service"
                                ? "info"
                                : "neutral"
                          }
                          showDot={false}
                        />
                      </td>

                      <td className="px-4 py-3">
                        <p className="tabular-nums font-semibold text-[#14121A]">
                          {formatCurrencySen(item.priceSen)}
                        </p>
                        {item.kind === "service" ? (
                          <p className="text-[11px] font-medium text-[#6B6779]">Service booking</p>
                        ) : item.isSoldOut ? (
                          <p className="text-[11px] font-semibold text-[#B54708]">Sold out</p>
                        ) : (
                          <p className="tabular-nums text-[11px] font-medium text-[#6B6779]">
                            Qty {item.availableQty}
                          </p>
                        )}
                      </td>

                      <td className="px-4 py-3">
                        <AdminStatusBadge status={item.status} />
                      </td>

                      <td className="px-4 py-3">
                        <div className="flex items-center justify-end gap-1.5">
                          <button
                            type="button"
                            onClick={() => openInspect(item)}
                            className="inline-flex items-center gap-1 rounded-lg border border-[#E2E0EB] bg-white px-2.5 py-1.5 text-[12px] font-semibold text-[#14121A] transition-colors hover:border-[#4E2A84] hover:text-[#4E2A84]"
                          >
                            <Eye className="h-3.5 w-3.5" aria-hidden="true" />
                            Inspect
                          </button>
                          <button
                            type="button"
                            disabled={busy}
                            onClick={() => setPendingModeration(item)}
                            className={`rounded-lg border px-2.5 py-1.5 text-[12px] font-semibold transition-colors disabled:opacity-45 ${
                              isHidden
                                ? "border-[#008285] bg-white text-[#008285] hover:bg-[#EDFAF7]"
                                : "border-[#F5D0CE] bg-[#FFF8F8] text-[#B42318] hover:border-[#B42318] hover:bg-[#FEF2F2]"
                            }`}
                          >
                            {isHidden ? "Restore" : "Hide"}
                          </button>
                        </div>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>

          <AdminPaginationBar
            page={slice.page}
            totalPages={slice.totalPages}
            totalCount={slice.totalCount}
            pageSize={slice.pageSize}
            onPageChange={(p) => pushParams({ listingsPage: String(p) })}
          />
        </div>
      )}

      {/* Right-Side Quick-Inspect Slide-Over Drawer */}
      {inspected ? (
        <div
          className="fixed inset-0 z-40 flex justify-end"
          role="dialog"
          aria-modal="true"
          aria-label={`Quick inspect ${inspected.title}`}
        >
          <button
            type="button"
            aria-label="Close quick inspect drawer"
            onClick={() => setInspected(null)}
            className="fixed inset-0 bg-[#14121A]/35 backdrop-blur-[1px]"
          />

          <aside className="relative z-10 flex h-full w-full max-w-[420px] flex-col border-l border-[#E2E0EB] bg-white shadow-[0_0_40px_rgba(20,18,26,0.16)]">
            {/* Drawer Header */}
            <div className="flex items-start justify-between gap-3 border-b border-[#F0EEF3] px-5 py-4">
              <div className="min-w-0">
                <p className="text-[11px] font-semibold uppercase tracking-[0.08em] text-[#6B6779]">
                  Quick Inspect
                </p>
                <h2 className="mt-0.5 truncate text-[16px] font-bold text-[#14121A]">
                  {inspected.title}
                </h2>
                <p className="font-mono text-[11.5px] text-[#6B6779]">{inspected.shortRef}</p>
              </div>
              <button
                type="button"
                onClick={() => setInspected(null)}
                aria-label="Close drawer"
                className="inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-xl text-[#6B6779] hover:bg-[#F5F4F8] hover:text-[#14121A]"
              >
                <X className="h-4.5 w-4.5" aria-hidden="true" />
              </button>
            </div>

            {/* Drawer Body */}
            <div className="flex-1 space-y-5 overflow-y-auto px-5 py-4">
              {/* Photo Gallery */}
              {inspected.imageUrls.length > 0 ? (
                <div className="space-y-2.5">
                  <div className="overflow-hidden rounded-2xl border border-[#E2E0EB] bg-[#FAF9FC]">
                    {/* eslint-disable-next-line @next/next/no-img-element */}
                    <img
                      src={inspected.imageUrls[activePhotoIdx] ?? inspected.imageUrls[0]}
                      alt={inspected.title}
                      className="h-56 w-full object-contain bg-[#FAF9FC]"
                    />
                  </div>
                  {inspected.imageUrls.length > 1 ? (
                    <div className="flex flex-wrap gap-2">
                      {inspected.imageUrls.map((url, idx) => (
                        <button
                          key={url}
                          type="button"
                          onClick={() => setActivePhotoIdx(idx)}
                          aria-label={`View photo ${idx + 1}`}
                          className={`h-12 w-12 overflow-hidden rounded-xl border-2 transition-colors ${
                            idx === activePhotoIdx
                              ? "border-[#4E2A84]"
                              : "border-transparent opacity-75 hover:opacity-100"
                          }`}
                        >
                          {/* eslint-disable-next-line @next/next/no-img-element */}
                          <img src={url} alt="" className="h-full w-full object-cover" />
                        </button>
                      ))}
                    </div>
                  ) : null}
                </div>
              ) : (
                <div className="flex h-44 flex-col items-center justify-center gap-2 rounded-2xl border border-dashed border-[#E2E0EB] bg-[#FAF9FC] text-xs font-medium text-[#6B6779]">
                  <Package className="h-6 w-6 text-[#8B869B]" aria-hidden="true" />
                  <span>No photos uploaded for this listing</span>
                </div>
              )}

              {/* Open Report Warning */}
              {inspected.openReportCount > 0 ? (
                <div className="flex items-center justify-between gap-2 rounded-xl border border-[#F9C6C2] bg-[#FEF2F2] px-3.5 py-2.5 text-xs">
                  <span className="flex items-center gap-2 font-bold text-[#B42318]">
                    <Flag className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                    {inspected.openReportCount} open community report
                    {inspected.openReportCount === 1 ? "" : "s"}
                  </span>
                  <Link
                    href="/admin/reports"
                    className="font-semibold text-[#B42318] underline hover:opacity-80"
                  >
                    View Reports
                  </Link>
                </div>
              ) : null}

              {/* Metadata Grid */}
              <dl className="grid grid-cols-2 gap-3 rounded-2xl border border-[#ECEAF3] bg-[#FAF9FC] p-3.5 text-[12.5px]">
                <div>
                  <dt className="text-[11px] font-medium text-[#6B6779]">Price</dt>
                  <dd className="tabular-nums mt-0.5 font-bold text-[#14121A]">
                    {formatCurrencySen(inspected.priceSen)}
                  </dd>
                </div>
                <div>
                  <dt className="text-[11px] font-medium text-[#6B6779]">Seller</dt>
                  <dd className="mt-0.5 truncate font-semibold text-[#14121A]">
                    {inspected.sellerName}
                  </dd>
                </div>
                <div>
                  <dt className="text-[11px] font-medium text-[#6B6779]">Category</dt>
                  <dd className="mt-0.5 font-medium text-[#14121A]">{inspected.categoryName}</dd>
                </div>
                <div>
                  <dt className="text-[11px] font-medium text-[#6B6779]">Stock</dt>
                  <dd className="mt-0.5 font-semibold text-[#14121A]">
                    {inspected.kind === "service"
                      ? "Service booking"
                      : inspected.isSoldOut
                        ? "Sold out (0)"
                        : `${inspected.availableQty} available`}
                  </dd>
                </div>
                <div>
                  <dt className="text-[11px] font-medium text-[#6B6779]">Status</dt>
                  <dd className="mt-1">
                    <AdminStatusBadge status={inspected.status} />
                  </dd>
                </div>
                <div>
                  <dt className="text-[11px] font-medium text-[#6B6779]">Last Updated</dt>
                  <dd className="tabular-nums mt-0.5 text-[11.5px] font-medium text-[#4A4656]">
                    {formatMytDateTime(inspected.updatedAt)}
                  </dd>
                </div>
              </dl>

              {/* Description */}
              <div>
                <h3 className="text-[12px] font-semibold text-[#6B6779]">Description</h3>
                <p className="mt-1.5 whitespace-pre-wrap rounded-xl border border-[#F0EEF3] bg-white p-3 text-[13px] leading-relaxed text-[#4A4656]">
                  {inspected.description || "No description provided by seller."}
                </p>
              </div>

              <Link
                href={`/listing/${inspected.id}`}
                target="_blank"
                rel="noopener noreferrer"
                className="inline-flex items-center gap-1.5 text-[12.5px] font-semibold text-[#4E2A84] hover:underline"
              >
                <span>Open Public Listing Page</span>
                <ExternalLink className="h-3.5 w-3.5" aria-hidden="true" />
              </Link>
            </div>

            {/* Drawer Footer Moderation Action */}
            <div className="border-t border-[#F0EEF3] bg-[#FAF9FC] px-5 py-3.5">
              <button
                type="button"
                disabled={busy}
                onClick={() => setPendingModeration(inspected)}
                className={`w-full rounded-xl border px-4 py-2.5 text-[13px] font-bold transition-colors disabled:opacity-45 ${
                  inspected.status === "hidden"
                    ? "border-[#008285] bg-[#008285] text-white hover:bg-[#006B6E]"
                    : "border-[#B42318] bg-white text-[#B42318] hover:bg-[#FEF2F2]"
                }`}
              >
                {inspected.status === "hidden" ? "Restore Listing" : "Hide Listing"}
              </button>
            </div>
          </aside>
        </div>
      ) : null}

      {/* Mandatory-Reason Moderation Confirmation Modal */}
      <AdminConfirmDialog
        open={pendingModeration !== null}
        title={
          pendingModeration?.status === "hidden" ? "Restore Listing" : "Hide Listing"
        }
        description={
          pendingModeration
            ? pendingModeration.status === "hidden"
              ? `Restore "${pendingModeration.title}" to its previous visibility status and notify the seller.`
              : `Hide "${pendingModeration.title}" from the marketplace and notify the seller. Sellers cannot un-hide admin-moderated listings.`
            : ""
        }
        confirmLabel={
          pendingModeration?.status === "hidden" ? "Restore Listing" : "Hide Listing"
        }
        tone={pendingModeration?.status === "hidden" ? "primary" : "danger"}
        requireReason
        reasonPlaceholder={
          pendingModeration?.status === "hidden"
            ? "Reason for restoring this listing..."
            : "Policy violation or moderation reason..."
        }
        pending={busy}
        onCancel={() => setPendingModeration(null)}
        onConfirm={handleConfirmModeration}
      />
    </div>
  );
}
