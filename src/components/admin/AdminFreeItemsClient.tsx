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
  Gift,
  MapPin,
  Search,
  X,
} from "lucide-react";
import { adminModerateFreeNoticeAction } from "@/app/marketplace-actions";
import { AdminConfirmDialog } from "@/components/admin/AdminConfirmDialog";
import { AdminPaginationBar } from "@/components/admin/AdminPaginationBar";
import {
  AdminEmptyState,
  AdminPageHeader,
  AdminStatusBadge,
  AdminUnavailableState,
} from "@/components/admin/ui/AdminPrimitives";
import type {
  AdminFreeItemModerationRow,
  AdminFreeItemsPageData,
} from "@/lib/admin/route-data";
import { formatMytDateTime } from "@/lib/financials/policy";

function formatExpiryShort(expiresAt: string, effectiveStatus: string, nowMs: number): string {
  if (effectiveStatus === "hidden") return "Hidden by admin";
  if (effectiveStatus === "closed") return "Closed by donor";
  const diffMs = Date.parse(expiresAt) - nowMs;
  if (Number.isNaN(diffMs) || diffMs <= 0) return "Expired";
  const hours = Math.ceil(diffMs / 3600000);
  if (hours < 24) return `Expires in ${hours}h`;
  const days = Math.ceil(diffMs / 86400000);
  return `Expires in ${days} day${days === 1 ? "" : "s"}`;
}

export function AdminFreeItemsClient({ data }: { data: AdminFreeItemsPageData }) {
  const router = useRouter();
  const searchParams = useSearchParams();
  const { slice, serverNow } = data;

  const [query, setQuery] = useState(slice.q);
  const [busy, setBusy] = useState(false);
  const [feedback, setFeedback] = useState<{ type: "ok" | "err"; text: string } | null>(null);
  const [inspected, setInspected] = useState<AdminFreeItemModerationRow | null>(null);
  const [activePhotoIdx, setActivePhotoIdx] = useState(0);
  const [pendingModeration, setPendingModeration] = useState<AdminFreeItemModerationRow | null>(
    null
  );

  useEffect(() => {
    if (!inspected || pendingModeration) return;
    function onKeyDown(e: KeyboardEvent) {
      if (e.key === "Escape") setInspected(null);
    }
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [inspected, pendingModeration]);

  function openInspect(item: AdminFreeItemModerationRow) {
    setInspected(item);
    setActivePhotoIdx(0);
  }

  function pushParams(updates: Record<string, string | null>) {
    const next = new URLSearchParams(searchParams.toString());
    for (const [k, v] of Object.entries(updates)) {
      if (!v || v === "all" || (k === "freePage" && v === "1")) {
        next.delete(k);
      } else {
        next.set(k, v);
      }
    }
    const qs = next.toString();
    router.push(qs ? `/admin/free-items?${qs}` : "/admin/free-items", { scroll: false });
  }

  async function handleConfirmModeration(reason: string) {
    if (!pendingModeration || busy) return;
    const target = pendingModeration;
    const hide = target.effectiveStatus !== "hidden";
    setBusy(true);
    setFeedback(null);
    try {
      const res = await adminModerateFreeNoticeAction({
        noticeId: target.id,
        hide,
        reason,
      });
      setFeedback({ type: res.ok ? "ok" : "err", text: res.message });
      if (res.ok) {
        setPendingModeration(null);
        if (inspected?.id === target.id) {
          setInspected({
            ...target,
            status: hide ? "hidden" : "active",
            effectiveStatus: hide ? "hidden" : "active",
          });
        }
        router.refresh();
      }
    } finally {
      setBusy(false);
    }
  }

  const hasFilters = Boolean(slice.q || slice.status !== "all");

  return (
    <div className="space-y-5">
      {/* Clean Page Header (no summary count pills) */}
      <AdminPageHeader
        title="Free Items"
        subtitle="Moderate non-commercial campus giveaway posts on the Free Items noticeboard."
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
          pushParams({ freeQ: query.trim() || null, freePage: "1" });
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
            placeholder="Search free items by title, donor, matric no, or pickup spot..."
            aria-label="Search free items"
            className="h-9 w-full rounded-xl border border-[#E2DFEC] bg-[#FAF9FC] pl-9 pr-3 text-[13px] text-[#14121A] transition-colors focus:border-[#4E2A84] focus:bg-white focus:outline-none"
          />
        </div>

        <select
          aria-label="Filter free items by status"
          value={slice.status}
          onChange={(e) => pushParams({ freeStatus: e.target.value, freePage: "1" })}
          className="h-9 rounded-xl border border-[#E2DFEC] bg-white px-3 text-[13px] font-medium text-[#14121A] focus:border-[#4E2A84] focus:outline-none"
        >
          <option value="all">All statuses</option>
          <option value="active">Active</option>
          <option value="expired">Expired</option>
          <option value="hidden">Hidden</option>
          <option value="closed">Closed</option>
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
              router.push("/admin/free-items", { scroll: false });
            }}
            className="h-9 rounded-xl border border-[#E2DFEC] px-3 text-[12.5px] font-semibold text-[#6B6779] hover:border-[#4E2A84] hover:text-[#4E2A84]"
          >
            Reset
          </button>
        ) : null}
      </form>

      {/* Main Free Items Table */}
      {slice.error ? (
        <AdminUnavailableState message={slice.error} />
      ) : slice.items.length === 0 ? (
        <div className="rounded-2xl border border-[#E2E0EB] bg-white p-6">
          <AdminEmptyState
            title="No free items match the current filter"
            description="Try clearing your search query or switching the status filter."
          />
        </div>
      ) : (
        <div className="overflow-hidden rounded-[18px] border border-[#E2E0EB] bg-white shadow-[0_1px_3px_rgba(20,18,26,0.03)]">
          <div className="overflow-x-auto">
            <table className="w-full min-w-[720px] text-left text-[13px]">
              <thead className="border-b border-[#ECEAF3] bg-[#FAF9FC] text-[11.5px] font-semibold text-[#6B6779]">
                <tr>
                  <th className="px-4 py-3">Item</th>
                  <th className="px-4 py-3">Donor</th>
                  <th className="px-4 py-3">Pickup Location</th>
                  <th className="px-4 py-3">Status</th>
                  <th className="px-4 py-3 text-right">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#F0EEF3]">
                {slice.items.map((item) => {
                  const isHidden = item.effectiveStatus === "hidden";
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
                            {item.imageUrls[0] ? (
                              // eslint-disable-next-line @next/next/no-img-element
                              <img
                                src={item.imageUrls[0]}
                                alt=""
                                className="h-full w-full object-cover transition-transform duration-150 group-hover:scale-105"
                              />
                            ) : (
                              <span className="flex h-full w-full items-center justify-center text-[#8B869B]">
                                <Gift className="h-4.5 w-4.5" aria-hidden="true" />
                              </span>
                            )}
                          </button>
                          <div className="min-w-0">
                            <div className="flex flex-wrap items-center gap-1.5">
                              <button
                                type="button"
                                onClick={() => openInspect(item)}
                                className="max-w-[230px] truncate text-left font-semibold text-[#14121A] hover:text-[#4E2A84] hover:underline"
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
                              {formatExpiryShort(item.expiresAt, item.effectiveStatus, serverNow)}
                            </p>
                          </div>
                        </div>
                      </td>

                      <td className="px-4 py-3">
                        <p className="font-semibold text-[#14121A]">{item.donorName}</p>
                        {item.donorMatric ? (
                          <p className="font-mono text-[11.5px] text-[#6B6779]">
                            {item.donorMatric}
                          </p>
                        ) : null}
                      </td>

                      <td className="max-w-[260px] px-4 py-3 text-[#4A4656]">
                        <p className="line-clamp-2 leading-snug">
                          {item.pickupLocation || "Not specified"}
                        </p>
                      </td>

                      <td className="px-4 py-3">
                        <AdminStatusBadge status={item.effectiveStatus} />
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
            onPageChange={(p) => pushParams({ freePage: String(p) })}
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
            {/* Drawer Header (no FREE-XXXXXX code) */}
            <div className="flex items-start justify-between gap-3 border-b border-[#F0EEF3] px-5 py-4">
              <div className="min-w-0">
                <p className="text-[11px] font-semibold uppercase tracking-[0.08em] text-[#6B6779]">
                  Quick Inspect
                </p>
                <h2 className="mt-0.5 truncate text-[16px] font-bold text-[#14121A]">
                  {inspected.title}
                </h2>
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
            <div className="flex-1 space-y-4 overflow-y-auto px-5 py-4">
              {/* Photo Gallery */}
              {inspected.imageUrls.length > 0 ? (
                <div className="space-y-2.5">
                  <div className="overflow-hidden rounded-2xl border border-[#E2E0EB] bg-[#FAF9FC]">
                    {/* eslint-disable-next-line @next/next/no-img-element */}
                    <img
                      src={inspected.imageUrls[activePhotoIdx] ?? inspected.imageUrls[0]}
                      alt={inspected.title}
                      className="h-52 w-full bg-[#FAF9FC] object-contain"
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
                <div className="flex h-40 flex-col items-center justify-center gap-2 rounded-2xl border border-dashed border-[#E2E0EB] bg-[#FAF9FC] text-xs font-medium text-[#6B6779]">
                  <Gift className="h-6 w-6 text-[#8B869B]" aria-hidden="true" />
                  <span>No photos uploaded for this giveaway post</span>
                </div>
              )}

              <div>
                <span className="inline-flex rounded-full bg-[#F3EEFA] px-2.5 py-1 text-[11px] font-semibold text-[#4E2A84]">
                  Non-commercial Noticeboard Post
                </span>
              </div>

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

              {/* Metadata Grid with Donor + Matric No. */}
              <dl className="grid grid-cols-2 gap-3 rounded-2xl border border-[#ECEAF3] bg-[#FAF9FC] p-3.5 text-[12.5px]">
                <div>
                  <dt className="text-[11px] font-medium text-[#6B6779]">Donor</dt>
                  <dd className="mt-0.5 font-semibold text-[#14121A]">{inspected.donorName}</dd>
                  {inspected.donorMatric ? (
                    <dd className="font-mono text-[11.5px] text-[#6B6779]">
                      {inspected.donorMatric}
                    </dd>
                  ) : null}
                </div>
                <div>
                  <dt className="text-[11px] font-medium text-[#6B6779]">Status</dt>
                  <dd className="mt-1">
                    <AdminStatusBadge status={inspected.effectiveStatus} />
                  </dd>
                </div>
                <div>
                  <dt className="text-[11px] font-medium text-[#6B6779]">Posted</dt>
                  <dd className="tabular-nums mt-0.5 text-[11.5px] font-medium text-[#4A4656]">
                    {formatMytDateTime(inspected.publishedAt)}
                  </dd>
                </div>
                <div>
                  <dt className="text-[11px] font-medium text-[#6B6779]">Expires</dt>
                  <dd className="tabular-nums mt-0.5 text-[11.5px] font-medium text-[#4A4656]">
                    {formatMytDateTime(inspected.expiresAt)}
                  </dd>
                </div>
              </dl>

              {/* Highlighted Pickup Location Card */}
              <div className="rounded-2xl border border-[#E6DFF5] bg-[#F5F1FB]/70 p-3.5">
                <p className="flex items-center gap-1.5 text-[11.5px] font-bold text-[#381C63]">
                  <MapPin className="h-3.5 w-3.5 text-[#4E2A84]" aria-hidden="true" />
                  Pickup Location
                </p>
                <p className="mt-1 whitespace-pre-wrap text-[13px] leading-relaxed text-[#14121A]">
                  {inspected.pickupLocation || "No pickup location provided."}
                </p>
              </div>

              {/* Description */}
              <div>
                <h3 className="text-[12px] font-semibold text-[#6B6779]">Description</h3>
                <p className="mt-1.5 whitespace-pre-wrap rounded-xl border border-[#F0EEF3] bg-white p-3 text-[13px] leading-relaxed text-[#4A4656]">
                  {inspected.description || "No description provided by donor."}
                </p>
              </div>

              <Link
                href={`/free-items?post=${encodeURIComponent(inspected.id)}`}
                target="_blank"
                rel="noopener noreferrer"
                className="inline-flex items-center gap-1.5 text-[12.5px] font-semibold text-[#4E2A84] hover:underline"
              >
                <span>Open Free Items Noticeboard</span>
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
                  inspected.effectiveStatus === "hidden"
                    ? "border-[#008285] bg-[#008285] text-white hover:bg-[#006B6E]"
                    : "border-[#B42318] bg-white text-[#B42318] hover:bg-[#FEF2F2]"
                }`}
              >
                {inspected.effectiveStatus === "hidden"
                  ? "Restore Free Item"
                  : "Hide Free Item"}
              </button>
            </div>
          </aside>
        </div>
      ) : null}

      {/* Mandatory-Reason Confirmation Modal */}
      <AdminConfirmDialog
        open={pendingModeration !== null}
        title={
          pendingModeration?.effectiveStatus === "hidden"
            ? "Restore Free Item"
            : "Hide Free Item"
        }
        description={
          pendingModeration
            ? pendingModeration.effectiveStatus === "hidden"
              ? `Restore "${pendingModeration.title}" to the Free Items noticeboard and notify the donor.`
              : `Hide "${pendingModeration.title}" from the Free Items noticeboard and notify the donor.`
            : ""
        }
        confirmLabel={
          pendingModeration?.effectiveStatus === "hidden"
            ? "Restore Free Item"
            : "Hide Free Item"
        }
        tone={pendingModeration?.effectiveStatus === "hidden" ? "primary" : "danger"}
        requireReason
        reasonPlaceholder={
          pendingModeration?.effectiveStatus === "hidden"
            ? "Reason for restoring this free item post..."
            : "Policy violation or moderation reason..."
        }
        pending={busy}
        onCancel={() => setPendingModeration(null)}
        onConfirm={handleConfirmModeration}
      />
    </div>
  );
}
