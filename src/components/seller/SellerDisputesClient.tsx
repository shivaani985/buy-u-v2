"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import {
  AlertCircle,
  ArrowLeft,
  Check,
  CheckCircle2,
  ChevronLeft,
  ChevronRight,
  Clock,
  ExternalLink,
  FileText,
  Gavel,
  Image as ImageIcon,
  Layers,
  Loader2,
  MapPin,
  Package,
  Receipt,
  Search,
  Shield,
  ShieldAlert,
  User,
  X,
} from "lucide-react";
import { submitDisputeResponseAction } from "@/app/disputes/actions";
import {
  DisputeEvidenceUploader,
  type UploadedEvidenceItem,
} from "@/components/disputes/DisputeEvidenceUploader";
import type {
  DisputeEvidenceLink,
  SellerDisputeItemView,
} from "@/lib/disputes/data";
import {
  buildSellerDisputeFinancialProjection,
  computeDisputeStatusCounts,
  filterAndSortSellerDisputes,
  getSubmittedEvidenceSummary,
  paginateSellerDisputes,
  type DisputeReporterFilterKey,
  type DisputeSortKey,
  type DisputeStatusFilterKey,
} from "@/lib/disputes/seller-disputes-view";
import {
  formatDisputeDate,
  getDisputeReasonLabel,
  getDisputeStatusBadge,
  getSellerDisputeEarningsDisplay,
} from "@/lib/disputes/validation";
import {
  getProtectionExpiresAt,
  isEligibleForWithdrawalRelease,
} from "@/lib/financials/policy";
import { formatCurrencySen, formatSenToRm } from "@/lib/format";

interface SellerDisputesClientProps {
  disputes: SellerDisputeItemView[];
  serverNow: number;
  initialCaseId?: string | null;
}

type DetailTabKey = "details" | "financial" | "evidence";

const PAGE_SIZE = 6;

const STATUS_CARDS: Array<{
  key: DisputeStatusFilterKey;
  label: string;
  icon: typeof Gavel;
}> = [
  { key: "all", label: "All Disputes", icon: Gavel },
  { key: "open", label: "Open", icon: Clock },
  { key: "under_review", label: "Under Review", icon: Layers },
  { key: "resolved", label: "Resolved", icon: CheckCircle2 },
];

function getResolutionShortLabel(dispute: SellerDisputeItemView): string {
  const rt = (dispute.resolutionType ?? "").toLowerCase();
  if (rt === "release_to_seller") return "Payment Released to Seller";
  if (rt === "full_refund") return "Full refund approved";
  if (rt === "partial_refund") return "Partial refund approved";
  return dispute.resolutionType ?? "—";
}

function EvidenceThumbnailButton({
  evidence,
  label,
  onPreview,
}: {
  evidence: DisputeEvidenceLink;
  label: string;
  onPreview: (ev: DisputeEvidenceLink, label: string) => void;
}) {
  const [imgFailed, setImgFailed] = useState(false);

  return (
    <button
      type="button"
      onClick={() => onPreview(evidence, label)}
      className="bu-press group relative flex h-20 w-20 cursor-pointer flex-col items-center justify-center overflow-hidden rounded-xl border border-[#E2E0EB] bg-[#FAF9FC] text-left transition-colors hover:border-[#4E2A84]/60 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#4E2A84]"
      aria-label={`Preview ${label}`}
    >
      {!imgFailed ? (
        // eslint-disable-next-line @next/next/no-img-element
        <img
          src={evidence.url}
          alt={label}
          loading="lazy"
          onError={() => setImgFailed(true)}
          className="h-full w-full object-cover transition-transform duration-150 group-hover:scale-105"
        />
      ) : (
        <div className="flex flex-col items-center justify-center gap-1 px-1 text-center text-[#6B6779]">
          <ImageIcon className="h-4 w-4" aria-hidden="true" />
          <span className="text-[10px] font-medium leading-tight">
            Open photo
          </span>
        </div>
      )}
      <span className="pointer-events-none absolute inset-x-0 bottom-0 bg-[#14121A]/65 px-1.5 py-0.5 text-center text-[10px] font-medium text-white">
        {label}
      </span>
    </button>
  );
}

export function SellerDisputesClient({
  disputes,
  serverNow,
  initialCaseId = null,
}: SellerDisputesClientProps) {
  const router = useRouter();

  // Filter / search / sort / pagination state
  const [statusFilter, setStatusFilter] =
    useState<DisputeStatusFilterKey>("all");
  const [reporterFilter, setReporterFilter] =
    useState<DisputeReporterFilterKey>("all");
  const [searchQuery, setSearchQuery] = useState("");
  const [sortBy, setSortBy] = useState<DisputeSortKey>("newest");
  const [page, setPage] = useState(1);

  // Selected case & mobile navigation state
  const [requestedCaseId, setRequestedCaseId] = useState<string | null>(
    initialCaseId
  );
  const [selectedCaseId, setSelectedCaseId] = useState<string | null>(() => {
    if (initialCaseId && disputes.some((d) => d.id === initialCaseId)) {
      return initialCaseId;
    }
    return initialCaseId ? null : (disputes[0]?.id ?? null);
  });
  const [mobileShowDetail, setMobileShowDetail] = useState<boolean>(
    Boolean(initialCaseId)
  );
  const [activeTab, setActiveTab] = useState<DetailTabKey>("details");

  // Authorized evidence lightbox preview state
  const [previewEvidence, setPreviewEvidence] = useState<{
    url: string;
    label: string;
    failed: boolean;
  } | null>(null);

  // In-memory per-case draft & upload state (never persisted to localStorage)
  const [draftById, setDraftById] = useState<Record<string, string>>({});
  const [evidenceById, setEvidenceById] = useState<
    Record<string, UploadedEvidenceItem[]>
  >({});
  const inFlight = useRef(new Set<string>());
  const blocked = useRef(new Set<string>());
  const [busyById, setBusyById] = useState(new Set<string>());
  const [blockedById, setBlockedById] = useState(new Set<string>());
  const [feedbackById, setFeedbackById] = useState<
    Record<string, { type: "success" | "error"; text: string }>
  >({});

  const counts = useMemo(
    () => computeDisputeStatusCounts(disputes),
    [disputes]
  );

  const filteredDisputes = useMemo(
    () =>
      filterAndSortSellerDisputes(disputes, {
        status: statusFilter,
        reporter: reporterFilter,
        query: searchQuery,
        sort: sortBy,
      }),
    [disputes, statusFilter, reporterFilter, searchQuery, sortBy]
  );

  const paginated = useMemo(
    () => paginateSellerDisputes(filteredDisputes, page, PAGE_SIZE),
    [filteredDisputes, page]
  );

  // Sync deep-link from ?case=<id>, #dispute-<id>, and browser Back/Forward
  useEffect(() => {
    function syncFromLocation() {
      const params = new URLSearchParams(window.location.search);
      const queryCase = params.get("case")?.trim() || null;
      const hash = window.location.hash;
      const hashCase = hash.startsWith("#dispute-")
        ? hash.slice("#dispute-".length).trim()
        : null;
      const targetId = queryCase || hashCase;

      if (!targetId) {
        setRequestedCaseId(null);
        setMobileShowDetail(false);
        return;
      }

      setRequestedCaseId(targetId);
      const exists = disputes.some((d) => d.id === targetId);
      if (exists) {
        // Ensure the requested case is visible even if filters would otherwise exclude it
        setStatusFilter("all");
        setReporterFilter("all");
        setSearchQuery("");
        setSelectedCaseId(targetId);
        setMobileShowDetail(true);

        const allSorted = filterAndSortSellerDisputes(disputes, {
          status: "all",
          reporter: "all",
          query: "",
          sort: sortBy,
        });
        const idx = allSorted.findIndex((d) => d.id === targetId);
        if (idx >= 0) {
          setPage(Math.floor(idx / PAGE_SIZE) + 1);
        }
      } else {
        // Do not silently switch to an unrelated dispute when requested ID is inaccessible
        setSelectedCaseId(null);
        setMobileShowDetail(true);
      }
    }

    syncFromLocation();
    window.addEventListener("popstate", syncFromLocation);
    window.addEventListener("hashchange", syncFromLocation);
    return () => {
      window.removeEventListener("popstate", syncFromLocation);
      window.removeEventListener("hashchange", syncFromLocation);
    };
  }, [disputes, sortBy]);

  // Close evidence preview modal on Escape
  useEffect(() => {
    if (!previewEvidence) return;
    function onKeyDown(e: KeyboardEvent) {
      if (e.key === "Escape") setPreviewEvidence(null);
    }
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [previewEvidence]);

  // Determine the currently displayed dispute (respecting explicit inaccessible case IDs)
  const isRequestedMissing =
    Boolean(requestedCaseId) &&
    !disputes.some((d) => d.id === requestedCaseId);

  const selectedDispute = useMemo(() => {
    if (isRequestedMissing) return null;
    if (selectedCaseId) {
      const match = filteredDisputes.find((d) => d.id === selectedCaseId);
      if (match) return match;
    }
    return filteredDisputes[0] ?? null;
  }, [filteredDisputes, isRequestedMissing, selectedCaseId]);

  function selectCase(disputeId: string, pushHistory = true) {
    setRequestedCaseId(disputeId);
    setSelectedCaseId(disputeId);
    setMobileShowDetail(true);
    setActiveTab("details");
    if (pushHistory && typeof window !== "undefined") {
      const url = new URL(window.location.href);
      url.searchParams.set("case", disputeId);
      url.hash = "";
      window.history.pushState({ caseId: disputeId }, "", url.toString());
    }
  }

  function clearRequestedCase() {
    setRequestedCaseId(null);
    setSelectedCaseId(filteredDisputes[0]?.id ?? null);
    setMobileShowDetail(false);
    if (typeof window !== "undefined") {
      const url = new URL(window.location.href);
      url.searchParams.delete("case");
      url.hash = "";
      window.history.pushState({}, "", url.toString());
    }
  }

  function hasUnsavedDraft(dispute: SellerDisputeItemView): boolean {
    const canRespond =
      dispute.reporterRole === "buyer" &&
      (dispute.status === "open" || dispute.status === "under_review");
    if (!canRespond) return false;
    const savedText = (dispute.sellerResponse ?? "").trim();
    const draftText = (draftById[dispute.id] ?? dispute.sellerResponse ?? "").trim();
    if (draftText !== savedText && draftText.length > 0) return true;
    const ev = evidenceById[dispute.id];
    if (ev && ev.some((item) => !item.submitted)) return true;
    return false;
  }

  async function handleSubmitResponse(dispute: SellerDisputeItemView) {
    const targetId = dispute.id;
    const responseText = (
      draftById[targetId] ??
      dispute.sellerResponse ??
      ""
    ).trim();
    const evidence =
      evidenceById[targetId] ??
      dispute.sellerEvidence.map(({ path, url }) => ({
        path,
        previewUrl: url,
        submitted: true,
      }));

    if (
      inFlight.current.has(targetId) ||
      blocked.current.has(targetId) ||
      responseText.length < 10
    ) {
      return;
    }

    inFlight.current.add(targetId);
    setBusyById(new Set(inFlight.current));
    setFeedbackById((prev) => {
      const next = { ...prev };
      delete next[targetId];
      return next;
    });

    try {
      const res = await submitDisputeResponseAction({
        disputeId: targetId,
        orderId: dispute.orderId,
        response: responseText,
        evidencePaths: evidence.map((e) => e.path),
      });
      setFeedbackById((prev) => ({
        ...prev,
        [targetId]: {
          type: res.ok ? "success" : "error",
          text: res.message,
        },
      }));
      if (res.ok) {
        setEvidenceById((prev) => ({
          ...prev,
          [targetId]: evidence.map((item) => ({ ...item, submitted: true })),
        }));
        router.refresh();
      }
    } catch {
      setFeedbackById((prev) => ({
        ...prev,
        [targetId]: {
          type: "error",
          text: "Network error while submitting response.",
        },
      }));
    } finally {
      inFlight.current.delete(targetId);
      setBusyById(new Set(inFlight.current));
    }
  }

  // Selected dispute computed views
  const selectedProjection = useMemo(
    () =>
      selectedDispute
        ? buildSellerDisputeFinancialProjection(selectedDispute, serverNow)
        : null,
    [selectedDispute, serverNow]
  );

  const selectedEvidence = useMemo(
    () =>
      selectedDispute ? getSubmittedEvidenceSummary(selectedDispute) : null,
    [selectedDispute]
  );

  const selectedCanRespond = Boolean(
    selectedDispute &&
      selectedDispute.reporterRole === "buyer" &&
      (selectedDispute.status === "open" ||
        selectedDispute.status === "under_review")
  );

  const selectedDraft = selectedDispute
    ? (draftById[selectedDispute.id] ?? selectedDispute.sellerResponse ?? "")
    : "";

  const selectedUploaded = selectedDispute
    ? (evidenceById[selectedDispute.id] ??
      selectedDispute.sellerEvidence.map(({ path, url }) => ({
        path,
        previewUrl: url,
        submitted: true,
      })))
    : [];

  return (
    <div className="space-y-4">
      {/* Row 1: Four Interactive Status Summary Cards */}
      <div
        role="group"
        aria-label="Filter disputes by status"
        className="grid grid-cols-2 gap-3.5 xl:grid-cols-4"
      >
        {STATUS_CARDS.map((card) => {
          const Icon = card.icon;
          const active = statusFilter === card.key;
          const count = counts[card.key];
          return (
            <button
              key={card.key}
              type="button"
              aria-pressed={active}
              onClick={() => {
                setStatusFilter(card.key);
                setPage(1);
                if (requestedCaseId && isRequestedMissing) {
                  clearRequestedCase();
                }
              }}
              className={`bu-press flex cursor-pointer items-center gap-2.5 rounded-[18px] p-3.5 text-left transition-colors duration-150 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#4E2A84] sm:gap-3.5 sm:p-4 ${
                active
                  ? "bg-[#4E2A84] text-white shadow-[0_8px_24px_rgba(78,42,132,0.2)]"
                  : "border border-[#ECEAF2] bg-white text-[#14121A] shadow-[0_2px_8px_rgba(20,18,26,0.04)] hover:border-[#4E2A84]/35"
              }`}
            >
              <div
                className={`flex h-10 w-10 shrink-0 items-center justify-center rounded-xl ${
                  active
                    ? "bg-white/15 text-white"
                    : "bg-[#EDE5F6] text-[#4E2A84]"
                }`}
              >
                <Icon className="h-5 w-5" strokeWidth={1.9} aria-hidden="true" />
              </div>
              <div className="min-w-0">
                <p
                  className={`truncate text-[13px] font-medium ${
                    active ? "text-white/85" : "text-[#5B5668]"
                  }`}
                >
                  {card.label}
                </p>
                <p
                  className={`tabular-price mt-0.5 text-[26px] font-bold leading-tight tracking-[-0.025em] ${
                    active ? "text-white" : "text-[#14121A]"
                  }`}
                >
                  {count}
                </p>
              </div>
            </button>
          );
        })}
      </div>

      {/* Row 2: Responsive Split-Panel Workspace (List-to-Detail on Mobile) */}
      <div className="grid grid-cols-1 items-start gap-4 lg:grid-cols-12">
        {/* LEFT PANEL (~36%): Searchable Dispute Case List */}
        <section
          aria-label="Dispute case list"
          className={`rounded-[18px] border border-[#ECEAF2] bg-white p-4 shadow-[0_2px_8px_rgba(20,18,26,0.04)] lg:col-span-5 xl:col-span-4 ${
            mobileShowDetail ? "hidden lg:block" : "block"
          }`}
        >
          <div className="flex items-center justify-between gap-2">
            <h2 className="text-[17px] font-semibold tracking-[-0.015em] text-[#14121A]">
              Disputes
            </h2>
            <span className="tabular-price text-[12px] font-medium text-[#6B6779]">
              {filteredDisputes.length}{" "}
              {filteredDisputes.length === 1 ? "case" : "cases"}
            </span>
          </div>

          {/* Search input */}
          <div className="relative mt-3">
            <Search
              className="pointer-events-none absolute top-1/2 left-3 h-4 w-4 -translate-y-1/2 text-[#7A7589]"
              aria-hidden="true"
            />
            <input
              type="text"
              role="searchbox"
              aria-label="Search disputes by order number, dispute reference, item, or buyer"
              value={searchQuery}
              onChange={(e) => {
                setSearchQuery(e.target.value);
                setPage(1);
              }}
              placeholder="Search order no., dispute ref, item, buyer..."
              className="h-9 w-full rounded-xl border border-transparent bg-[#F0EEF3] pr-8 pl-9 text-[13px] text-[#14121A] placeholder:text-[#7A7589] transition-colors focus:border-[#4E2A84] focus:bg-white focus:outline-none"
            />
            {searchQuery ? (
              <button
                type="button"
                onClick={() => {
                  setSearchQuery("");
                  setPage(1);
                }}
                aria-label="Clear dispute search"
                className="absolute top-1/2 right-2 -translate-y-1/2 rounded-md p-0.5 text-[#7A7589] hover:text-[#14121A]"
              >
                <X className="h-3.5 w-3.5" aria-hidden="true" />
              </button>
            ) : null}
          </div>

          {/* Reporter filter + Sort dropdown */}
          <div className="mt-2.5 grid grid-cols-2 gap-2">
            <select
              aria-label="Filter by reporter role"
              value={reporterFilter}
              onChange={(e) => {
                setReporterFilter(e.target.value as DisputeReporterFilterKey);
                setPage(1);
              }}
              className="h-9 cursor-pointer rounded-xl border border-[#E2E0EB] bg-white px-2.5 text-[12.5px] font-medium text-[#14121A] focus:border-[#4E2A84] focus:outline-none"
            >
              <option value="all">Reporter: All</option>
              <option value="buyer">Reporter: Buyer</option>
              <option value="seller">Reporter: Seller</option>
            </select>

            <select
              aria-label="Sort disputes"
              value={sortBy}
              onChange={(e) => {
                setSortBy(e.target.value as DisputeSortKey);
                setPage(1);
              }}
              className="h-9 cursor-pointer rounded-xl border border-[#E2E0EB] bg-white px-2.5 text-[12.5px] font-medium text-[#14121A] focus:border-[#4E2A84] focus:outline-none"
            >
              <option value="newest">Newest First</option>
              <option value="oldest">Oldest First</option>
            </select>
          </div>

          {/* Compact Case Rows */}
          {paginated.pageItems.length === 0 ? (
            <div className="mt-4 rounded-2xl border border-dashed border-[#E2E0EB] bg-[#FAF9FC] px-4 py-8 text-center">
              <div className="mx-auto flex h-10 w-10 items-center justify-center rounded-xl bg-white text-[#4E2A84] shadow-[0_1px_4px_rgba(20,18,26,0.05)]">
                <ShieldAlert className="h-5 w-5" aria-hidden="true" />
              </div>
              <p className="mt-2.5 text-[13.5px] font-semibold text-[#14121A]">
                {disputes.length === 0
                  ? "No disputes yet"
                  : "No matching disputes"}
              </p>
              <p className="mt-1 text-[12px] text-[#6B6779]">
                {disputes.length === 0
                  ? "Disputes reported by buyers or sellers on your orders will appear here."
                  : "Try adjusting your status, reporter filter, or search term."}
              </p>
              {disputes.length > 0 ? (
                <button
                  type="button"
                  onClick={() => {
                    setStatusFilter("all");
                    setReporterFilter("all");
                    setSearchQuery("");
                    setPage(1);
                  }}
                  className="mt-2.5 text-[12.5px] font-semibold text-[#4E2A84] hover:underline"
                >
                  Reset filters
                </button>
              ) : null}
            </div>
          ) : (
            <ul className="mt-3 space-y-2" aria-label="Filtered dispute cases">
              {paginated.pageItems.map((dispute) => {
                const isSelected = selectedDispute?.id === dispute.id;
                const badge = getDisputeStatusBadge(dispute.status);
                const earnings = getSellerDisputeEarningsDisplay(dispute, serverNow);
                const primaryItem = dispute.items[0];
                const extraItemsCount = Math.max(0, dispute.items.length - 1);
                const draftUnsaved = hasUnsavedDraft(dispute);

                return (
                  <li key={dispute.id} id={`dispute-${dispute.id}`}>
                    <button
                      type="button"
                      onClick={() => selectCase(dispute.id)}
                      aria-current={isSelected ? "true" : undefined}
                      className={`bu-press flex w-full cursor-pointer items-center gap-3 rounded-2xl border p-3 text-left transition-colors duration-150 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#4E2A84] ${
                        isSelected
                          ? "border-[#4E2A84]/50 bg-[#F5F0FC]"
                          : "border-[#ECEAF2] bg-white hover:border-[#4E2A84]/25 hover:bg-[#FAF9FC]"
                      }`}
                    >
                      {/* Representative Thumbnail */}
                      <div className="flex h-11 w-11 shrink-0 items-center justify-center overflow-hidden rounded-xl border border-[#ECEAF2] bg-[#FAF9FC] text-[#8A8599]">
                        {primaryItem?.imageUrl ? (
                          // eslint-disable-next-line @next/next/no-img-element
                          <img
                            src={primaryItem.imageUrl}
                            alt=""
                            loading="lazy"
                            className="h-full w-full object-cover"
                          />
                        ) : (
                          <Package className="h-4 w-4" aria-hidden="true" />
                        )}
                      </div>

                      {/* Middle: Order ref, Dispute ref, Item */}
                      <div className="min-w-0 flex-1">
                        <div className="flex items-center gap-1.5">
                          <span className="truncate text-[13px] font-bold text-[#14121A]">
                            #{dispute.orderCode}
                          </span>
                          {draftUnsaved ? (
                            <span
                              className="inline-flex shrink-0 items-center rounded-full bg-[#FEF3E6] px-1.5 py-0.5 text-[10px] font-semibold text-[#B54708]"
                              title="Unsaved response draft"
                            >
                              Draft
                            </span>
                          ) : null}
                        </div>
                        <p className="truncate text-[11px] font-medium text-[#7A7589]">
                          {dispute.disputeCode}
                        </p>
                        <p className="mt-0.5 truncate text-[12.5px] font-medium text-[#14121A]">
                          {primaryItem?.title ?? "Order item"}
                          {extraItemsCount > 0 ? (
                            <span className="ml-1 text-[11.5px] font-normal text-[#6B6779]">
                              +{extraItemsCount} more
                            </span>
                          ) : null}
                        </p>
                        {primaryItem ? (
                          <p className="tabular-price whitespace-nowrap text-[11.5px] text-[#6B6779]">
                            Qty {primaryItem.quantity} &times;{" "}
                            {formatSenToRm(primaryItem.unitSen)}
                          </p>
                        ) : null}
                      </div>

                      {/* Right: Status badge + Financial cue + Chevron */}
                      <div className="flex shrink-0 items-center gap-1.5">
                        <div className="text-right">
                          <span
                            className={`inline-flex items-center rounded-full border px-2 py-0.5 text-[10.5px] font-semibold ${badge.toneClass}`}
                          >
                            {badge.label}
                          </span>
                          <p className="mt-1 text-[10.5px] text-[#6B6779]">
                            {earnings.label}
                          </p>
                          <p className="tabular-price whitespace-nowrap text-[12.5px] font-bold text-[#14121A]">
                            {earnings.amountSen !== null
                              ? formatCurrencySen(earnings.amountSen)
                              : "Unavailable"}
                          </p>
                        </div>
                        <ChevronRight
                          className={`h-4 w-4 shrink-0 ${
                            isSelected ? "text-[#4E2A84]" : "text-[#9A95AA]"
                          }`}
                          aria-hidden="true"
                        />
                      </div>
                    </button>
                  </li>
                );
              })}
            </ul>
          )}

          {/* Pagination Footer (6 per page) */}
          <div className="mt-4 flex flex-wrap items-center justify-between gap-2 border-t border-[#F0EEF3] pt-3 text-[12px] text-[#5B5668]">
            <p className="tabular-price">
              {paginated.totalItems === 0
                ? "Showing 0 disputes"
                : `Showing ${paginated.startItem}–${paginated.endItem} of ${paginated.totalItems} ${paginated.totalItems === 1 ? "dispute" : "disputes"}`}
            </p>

            {paginated.totalPages > 1 ? (
              <div className="flex items-center gap-1">
                <button
                  type="button"
                  disabled={paginated.currentPage <= 1}
                  onClick={() => setPage((p) => Math.max(1, p - 1))}
                  aria-label="Previous disputes page"
                  className="bu-press flex h-7 w-7 cursor-pointer items-center justify-center rounded-lg border border-[#E2E0EB] bg-white text-[#4A4656] hover:border-[#4E2A84]/40 hover:text-[#4E2A84] disabled:cursor-not-allowed disabled:opacity-40"
                >
                  <ChevronLeft className="h-3.5 w-3.5" aria-hidden="true" />
                </button>
                {Array.from(
                  { length: paginated.totalPages },
                  (_, i) => i + 1
                ).map((num) => (
                  <button
                    key={num}
                    type="button"
                    onClick={() => setPage(num)}
                    aria-current={num === paginated.currentPage ? "page" : undefined}
                    className={`bu-press tabular-price flex h-7 min-w-[28px] cursor-pointer items-center justify-center rounded-lg px-1.5 text-[12px] font-semibold ${
                      num === paginated.currentPage
                        ? "bg-[#4E2A84] text-white"
                        : "text-[#4A4656] hover:bg-[#F0EEF3]"
                    }`}
                  >
                    {num}
                  </button>
                ))}
                <button
                  type="button"
                  disabled={paginated.currentPage >= paginated.totalPages}
                  onClick={() =>
                    setPage((p) => Math.min(paginated.totalPages, p + 1))
                  }
                  aria-label="Next disputes page"
                  className="bu-press flex h-7 w-7 cursor-pointer items-center justify-center rounded-lg border border-[#E2E0EB] bg-white text-[#4A4656] hover:border-[#4E2A84]/40 hover:text-[#4E2A84] disabled:cursor-not-allowed disabled:opacity-40"
                >
                  <ChevronRight className="h-3.5 w-3.5" aria-hidden="true" />
                </button>
              </div>
            ) : null}
          </div>
        </section>

        {/* RIGHT PANEL (~64%): Selected Dispute Workspace */}
        <section
          aria-label="Selected dispute details"
          className={`rounded-[18px] border border-[#ECEAF2] bg-white p-5 shadow-[0_2px_8px_rgba(20,18,26,0.04)] lg:col-span-7 xl:col-span-8 ${
            mobileShowDetail ? "block" : "hidden lg:block"
          }`}
        >
          {/* Mobile Back to Disputes button */}
          <div className="mb-3 lg:hidden">
            <button
              type="button"
              onClick={() => setMobileShowDetail(false)}
              className="bu-press inline-flex cursor-pointer items-center gap-1.5 text-[13px] font-semibold text-[#4E2A84] hover:underline"
            >
              <ArrowLeft className="h-4 w-4" aria-hidden="true" />
              <span>Back to Disputes</span>
            </button>
          </div>

          {isRequestedMissing ? (
            <div className="rounded-2xl border border-dashed border-[#E2E0EB] bg-[#FAF9FC] px-6 py-12 text-center">
              <div className="mx-auto flex h-11 w-11 items-center justify-center rounded-xl bg-[#FEF2F2] text-[#B42318]">
                <AlertCircle className="h-5 w-5" aria-hidden="true" />
              </div>
              <h2 className="mt-3 text-[16px] font-semibold text-[#14121A]">
                Dispute not found or inaccessible
              </h2>
              <p className="mx-auto mt-1 max-w-md text-[13px] text-[#6B6779]">
                The requested dispute link does not match an accessible dispute
                on your seller account.
              </p>
              {disputes.length > 0 ? (
                <button
                  type="button"
                  onClick={clearRequestedCase}
                  className="bu-press mt-4 inline-flex cursor-pointer items-center rounded-xl bg-[#4E2A84] px-4 py-2 text-[13px] font-semibold text-white hover:bg-[#381C63]"
                >
                  View available disputes
                </button>
              ) : null}
            </div>
          ) : !selectedDispute || !selectedProjection || !selectedEvidence ? (
            <div className="rounded-2xl border border-dashed border-[#E2E0EB] bg-[#FAF9FC] px-6 py-14 text-center">
              <div className="mx-auto flex h-11 w-11 items-center justify-center rounded-xl bg-white text-[#4E2A84] shadow-[0_1px_4px_rgba(20,18,26,0.05)]">
                <ShieldAlert className="h-5 w-5" aria-hidden="true" />
              </div>
              <h2 className="mt-3 text-[16px] font-semibold text-[#14121A]">
                No dispute selected
              </h2>
              <p className="mt-1 text-[13px] text-[#6B6779]">
                {disputes.length === 0
                  ? "When a buyer or seller opens a dispute on one of your orders, full details will appear here."
                  : "Select a dispute from the list to inspect its timeline, financial breakdown, and evidence."}
              </p>
            </div>
          ) : (
            <div className="space-y-4">
              {/* Selected Dispute Header */}
              <div className="flex flex-wrap items-start justify-between gap-3 border-b border-[#F0EEF3] pb-4">
                <div className="min-w-0">
                  <div className="flex flex-wrap items-center gap-2.5">
                    <h2 className="text-[20px] font-bold tracking-[-0.02em] text-[#14121A]">
                      Dispute {selectedDispute.disputeCode}
                    </h2>
                    <span
                      className={`inline-flex items-center rounded-full border px-2.5 py-0.5 text-[11.5px] font-semibold ${getDisputeStatusBadge(selectedDispute.status).toneClass}`}
                    >
                      {getDisputeStatusBadge(selectedDispute.status).label}
                    </span>
                  </div>
                  <p className="mt-1 text-[13px] text-[#5B5668]">
                    Order{" "}
                    <span className="font-semibold text-[#14121A]">
                      #{selectedDispute.orderCode}
                    </span>{" "}
                    &middot; Reported{" "}
                    {formatDisputeDate(selectedDispute.createdAt)} MYT
                  </p>
                </div>

                <Link
                  href={`/seller/orders/${selectedDispute.orderId}`}
                  className="bu-press inline-flex h-9 shrink-0 items-center gap-1.5 rounded-xl border border-[#E2E0EB] bg-white px-3.5 text-[13px] font-semibold text-[#14121A] transition-colors hover:border-[#4E2A84]/45 hover:text-[#4E2A84]"
                >
                  <span>View Order Details</span>
                  <ExternalLink className="h-3.5 w-3.5" aria-hidden="true" />
                </Link>
              </div>

              {/* Associated Order Summary */}
              <div className="flex flex-col gap-3 rounded-2xl border border-[#ECEAF2] bg-[#FAF9FC] p-3.5 sm:flex-row sm:items-center sm:justify-between">
                <div className="min-w-0 flex-1 space-y-2.5">
                  {selectedDispute.items.map((item) => (
                    <div key={item.id} className="flex items-center gap-3">
                      <div className="flex h-11 w-11 shrink-0 items-center justify-center overflow-hidden rounded-xl border border-[#E2E0EB] bg-white text-[#8A8599]">
                        {item.imageUrl ? (
                          // eslint-disable-next-line @next/next/no-img-element
                          <img
                            src={item.imageUrl}
                            alt={item.title}
                            className="h-full w-full object-cover"
                          />
                        ) : (
                          <Package className="h-4 w-4" aria-hidden="true" />
                        )}
                      </div>
                      <div className="min-w-0">
                        <div className="flex flex-wrap items-center gap-1.5">
                          <p className="truncate text-[13.5px] font-semibold text-[#14121A]">
                            {item.title}
                          </p>
                          <span
                            className={`inline-flex shrink-0 rounded-full px-2 py-0.5 text-[10.5px] font-semibold ${
                              item.isService
                                ? "bg-[#E4F0FC] text-[#14538A]"
                                : "bg-[#EDE5F6] text-[#4E2A84]"
                            }`}
                          >
                            {item.isService ? "Service" : "Product"}
                          </span>
                        </div>
                        <p className="tabular-price text-[12px] text-[#5B5668]">
                          Qty {item.quantity} &times;{" "}
                          {formatSenToRm(item.unitSen)}
                          {item.variantLabel ? (
                            <span className="ml-1.5 text-[#7A7589]">
                              &middot; {item.variantLabel}
                            </span>
                          ) : null}
                        </p>
                      </div>
                    </div>
                  ))}
                  <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-[12px] text-[#6B6779]">
                    <span className="inline-flex items-center gap-1">
                      <User className="h-3.5 w-3.5 text-[#4E2A84]" aria-hidden="true" />
                      <span>Buyer: {selectedDispute.buyerName}</span>
                    </span>
                    {!selectedDispute.isServiceOrder ? (
                      <span className="inline-flex items-center gap-1">
                        <MapPin className="h-3.5 w-3.5 text-[#4E2A84]" aria-hidden="true" />
                        <span>{selectedDispute.collectionAreaName}</span>
                      </span>
                    ) : selectedDispute.items[0]?.serviceMode ? (
                      <span className="capitalize">
                        Mode: {selectedDispute.items[0].serviceMode.replace(/_/g, " ")}
                      </span>
                    ) : null}
                  </div>
                </div>

                {/* Separated Financial Status Pill Box */}
                <div className="shrink-0 rounded-xl border border-[#E2E0EB] bg-white px-3.5 py-2.5 sm:text-right">
                  <p className="text-[11px] font-medium text-[#6B6779]">
                    {selectedDispute.status === "resolved"
                      ? "Net earnings after dispute"
                      : "Order net earnings"}
                  </p>
                  <p className="tabular-price mt-0.5 whitespace-nowrap text-[16px] font-bold text-[#14121A]">
                    {selectedProjection.adjustedSellerNetSen !== null
                      ? formatCurrencySen(
                          selectedProjection.adjustedSellerNetSen
                        )
                      : "Unavailable"}
                  </p>
                  <p
                    className={`mt-0.5 text-[11.5px] font-semibold ${selectedProjection.earningsDisplay.toneClass}`}
                  >
                    {selectedProjection.earningsDisplay.label}
                  </p>
                </div>
              </div>

              {/* Internal Section Navigation Tabs */}
              <div
                role="tablist"
                aria-label="Dispute detail sections"
                className="flex flex-wrap items-center gap-2"
              >
                {[
                  { id: "details" as const, label: "Case Details", icon: FileText },
                  {
                    id: "financial" as const,
                    label: "Financial Summary",
                    icon: Receipt,
                  },
                  {
                    id: "evidence" as const,
                    label: `Evidence (${selectedEvidence.totalCount})`,
                    icon: ImageIcon,
                  },
                ].map((tab) => {
                  const Icon = tab.icon;
                  const isActive = activeTab === tab.id;
                  return (
                    <button
                      key={tab.id}
                      type="button"
                      role="tab"
                      aria-selected={isActive}
                      onClick={() => setActiveTab(tab.id)}
                      className={`bu-press inline-flex h-9 cursor-pointer items-center gap-1.5 rounded-xl px-3.5 text-[13px] font-semibold transition-colors duration-150 ${
                        isActive
                          ? "bg-[#4E2A84] text-white shadow-[0_2px_8px_rgba(78,42,132,0.2)]"
                          : "border border-[#E2E0EB] bg-white text-[#4A4656] hover:border-[#4E2A84]/40 hover:text-[#14121A]"
                      }`}
                    >
                      <Icon className="h-3.5 w-3.5" aria-hidden="true" />
                      <span>{tab.label}</span>
                    </button>
                  );
                })}
              </div>

              {/* TAB 1: CASE DETAILS */}
              {activeTab === "details" ? (
                <div className="space-y-4">
                  {/* Side-by-side Case Summary + Payment & Earnings */}
                  <div className="grid grid-cols-1 gap-4 2xl:grid-cols-2">
                    {/* Case Summary */}
                    <div className="rounded-2xl border border-[#ECEAF2] bg-white p-4">
                      <h3 className="text-[15px] font-semibold text-[#14121A]">
                        Case Summary
                      </h3>
                      <dl className="mt-3 space-y-2.5 text-[13px]">
                        <div className="flex items-start justify-between gap-3">
                          <dt className="text-[#6B6779]">Reported by</dt>
                          <dd className="text-right font-medium capitalize text-[#14121A]">
                            {selectedDispute.reporterRole === "seller"
                              ? "Seller"
                              : "Buyer"}
                          </dd>
                        </div>
                        <div className="flex items-start justify-between gap-3">
                          <dt className="text-[#6B6779]">Reason</dt>
                          <dd className="max-w-[65%] text-right font-medium text-[#14121A]">
                            {selectedDispute.customReason
                              ? `Other (${selectedDispute.customReason})`
                              : (selectedDispute.isServiceOrder
                                  ? getDisputeReasonLabel(
                                      selectedDispute.reasonCode,
                                      true
                                    )
                                  : selectedDispute.reason) ??
                                selectedDispute.reason}
                          </dd>
                        </div>
                        <div className="flex items-center justify-between gap-3">
                          <dt className="text-[#6B6779]">Status (Case)</dt>
                          <dd>
                            <span
                              className={`inline-flex rounded-full border px-2 py-0.5 text-[11px] font-semibold ${getDisputeStatusBadge(selectedDispute.status).toneClass}`}
                            >
                              {getDisputeStatusBadge(selectedDispute.status).label}
                            </span>
                          </dd>
                        </div>
                        <div className="flex items-center justify-between gap-3">
                          <dt className="text-[#6B6779]">
                            Financial Settlement
                          </dt>
                          <dd>
                            <span
                              className={`inline-flex rounded-full px-2 py-0.5 text-[11px] font-semibold ${selectedProjection.settlementToneClass}`}
                            >
                              {selectedProjection.settlementLabel}
                            </span>
                          </dd>
                        </div>
                        {selectedDispute.status === "resolved" ? (
                          <div className="flex items-start justify-between gap-3">
                            <dt className="text-[#6B6779]">Resolution</dt>
                            <dd className="text-right font-medium text-[#14121A]">
                              {getResolutionShortLabel(selectedDispute)}
                            </dd>
                          </div>
                        ) : null}
                        <div className="flex items-start justify-between gap-3">
                          <dt className="text-[#6B6779]">Opened at</dt>
                          <dd className="tabular-price text-right text-[#14121A]">
                            {formatDisputeDate(selectedDispute.createdAt)} MYT
                          </dd>
                        </div>
                        {selectedDispute.resolvedAt ? (
                          <div className="flex items-start justify-between gap-3">
                            <dt className="text-[#6B6779]">Resolved at</dt>
                            <dd className="tabular-price text-right text-[#14121A]">
                              {formatDisputeDate(selectedDispute.resolvedAt)} MYT
                            </dd>
                          </div>
                        ) : null}
                      </dl>
                    </div>

                    {/* Payment & Earnings Compact Breakdown */}
                    <PaymentEarningsCard
                      dispute={selectedDispute}
                      projection={selectedProjection}
                    />
                  </div>

                  {/* Case Timeline + Separate Financial Settlement Callout */}
                  <div className="rounded-2xl border border-[#ECEAF2] bg-white p-4">
                    <h3 className="text-[15px] font-semibold text-[#14121A]">
                      Case Timeline
                    </h3>
                    <div className="mt-3 grid grid-cols-1 items-center gap-4 xl:grid-cols-12">
                      <ol className="grid grid-cols-3 gap-2 xl:col-span-7">
                        {[
                          {
                            label: "Opened",
                            current: selectedDispute.status === "open",
                            done: true,
                            ts: formatDisputeDate(selectedDispute.createdAt),
                          },
                          {
                            label: "Under Review",
                            current: selectedDispute.status === "under_review",
                            done:
                              selectedDispute.status === "under_review" ||
                              selectedDispute.status === "resolved",
                            ts: formatDisputeDate(selectedDispute.underReviewAt),
                          },
                          {
                            label: "Resolved",
                            current: selectedDispute.status === "resolved",
                            done: selectedDispute.status === "resolved",
                            ts: formatDisputeDate(selectedDispute.resolvedAt),
                          },
                        ].map((step, idx) => (
                          <li
                            key={step.label}
                            aria-current={step.current ? "step" : undefined}
                            className="flex flex-col items-start gap-1.5 rounded-xl bg-[#FAF9FC] p-2.5"
                          >
                            <div className="flex items-center gap-2">
                              <span
                                aria-hidden="true"
                                className={`flex h-5 w-5 shrink-0 items-center justify-center rounded-full text-[10px] font-bold ${
                                  step.done
                                    ? "bg-[#4E2A84] text-white"
                                    : "border border-[#D5D1E3] bg-white text-[#6B6779]"
                                }`}
                              >
                                {step.done ? (
                                  <Check className="h-3 w-3" />
                                ) : (
                                  idx + 1
                                )}
                              </span>
                              <span
                                className={`text-[12.5px] font-semibold ${
                                  step.done
                                    ? "text-[#14121A]"
                                    : "text-[#5B5668]"
                                }`}
                              >
                                {step.label}
                              </span>
                            </div>
                            {step.ts ? (
                              <span className="tabular-price text-[11px] leading-snug text-[#5B5668]">
                                {step.ts} MYT
                              </span>
                            ) : (
                              <span className="text-[11px] text-[#8A8599]">
                                —
                              </span>
                            )}
                          </li>
                        ))}
                      </ol>

                      {/* Separate Financial Settlement Status Callout */}
                      <div className="rounded-xl border border-[#ECEAF2] bg-[#FAF9FC] p-3 text-[12.5px] xl:col-span-5">
                        <p className="font-semibold text-[#14121A]">
                          {selectedProjection.settlementLabel}
                        </p>
                        <p className="mt-1 leading-relaxed text-[#5B5668]">
                          {selectedDispute.status !== "resolved"
                            ? "Disputed order earnings remain frozen until Buy-U admin records a resolution and any required settlement completes."
                            : selectedProjection.isRefundDecision
                              ? selectedProjection.refundCompleted
                                ? `Refund executed${selectedDispute.refund?.completedAt ? ` on ${formatDisputeDate(selectedDispute.refund.completedAt)} MYT` : ""}. ${selectedProjection.currentSettlement ? "The applicable earnings hold has ended." : "Historical settlement rules apply."}`
                                : "An administrative refund decision is recorded, but earnings remain frozen until refund execution succeeds."
                              : selectedProjection.currentSettlement
                                ? "This dispute is resolved and the applicable earnings hold has ended."
                                : "No refund was issued under this decision. Earnings follow the settlement rules in effect when recorded."}
                        </p>
                      </div>
                    </div>
                  </div>

                  {/* Reports & Responses + Admin Resolution */}
                  <div className="grid grid-cols-1 gap-4 xl:grid-cols-2">
                    {/* Original Report & Counterparty Response */}
                    <div className="space-y-3">
                      {selectedDispute.description ? (
                        <div className="rounded-2xl border border-[#ECEAF2] bg-white p-4">
                          <div className="flex items-center justify-between gap-2">
                            <h3 className="text-[14px] font-semibold text-[#14121A]">
                              {selectedDispute.reporterRole === "seller"
                                ? "Seller Report"
                                : "Buyer Report"}
                            </h3>
                            <span className="tabular-price text-[11.5px] text-[#6B6779]">
                              {formatDisputeDate(selectedDispute.createdAt)} MYT
                            </span>
                          </div>
                          <p className="mt-2 whitespace-pre-wrap break-words text-[13.5px] leading-relaxed text-[#14121A]">
                            {selectedDispute.description}
                          </p>
                          {selectedDispute.reportEvidence.length > 0 ? (
                            <div className="mt-3 flex flex-wrap gap-2">
                              {selectedDispute.reportEvidence.map((ev, i) => (
                                <EvidenceThumbnailButton
                                  key={ev.path}
                                  evidence={ev}
                                  label={`Photo ${i + 1}`}
                                  onPreview={(item, lbl) =>
                                    setPreviewEvidence({
                                      url: item.url,
                                      label: `${selectedDispute.reporterRole === "seller" ? "Seller Report" : "Buyer Report"} · ${lbl}`,
                                      failed: false,
                                    })
                                  }
                                />
                              ))}
                            </div>
                          ) : null}
                        </div>
                      ) : null}

                      {/* Counterparty Response */}
                      {(() => {
                        const respText =
                          selectedDispute.reporterRole === "seller"
                            ? selectedDispute.buyerResponse
                            : selectedDispute.sellerResponse;
                        const respAt =
                          selectedDispute.reporterRole === "seller"
                            ? selectedDispute.buyerRespondedAt
                            : selectedDispute.sellerRespondedAt;
                        const respEv =
                          selectedDispute.reporterRole === "seller"
                            ? selectedDispute.buyerEvidence
                            : selectedDispute.sellerEvidence;
                        const respLabel =
                          selectedDispute.reporterRole === "seller"
                            ? "Buyer Response"
                            : "Seller Response";
                        if (!respText) return null;
                        return (
                          <div className="rounded-2xl border border-[#DDF5F2] bg-[#F4FBFB] p-4">
                            <div className="flex items-center justify-between gap-2">
                              <h3 className="text-[14px] font-semibold text-[#008386]">
                                {respLabel}
                              </h3>
                              {respAt ? (
                                <span className="tabular-price text-[11.5px] text-[#5B5668]">
                                  {formatDisputeDate(respAt)} MYT
                                </span>
                              ) : null}
                            </div>
                            <p className="mt-2 whitespace-pre-wrap break-words text-[13.5px] leading-relaxed text-[#14121A]">
                              {respText}
                            </p>
                            {respEv.length > 0 ? (
                              <div className="mt-3 flex flex-wrap gap-2">
                                {respEv.map((ev, i) => (
                                  <EvidenceThumbnailButton
                                    key={ev.path}
                                    evidence={ev}
                                    label={`Photo ${i + 1}`}
                                    onPreview={(item, lbl) =>
                                      setPreviewEvidence({
                                        url: item.url,
                                        label: `${respLabel} · ${lbl}`,
                                        failed: false,
                                      })
                                    }
                                  />
                                ))}
                              </div>
                            ) : null}
                          </div>
                        );
                      })()}
                    </div>

                    {/* Buy-U Admin Resolution (Resolved cases only) */}
                    {selectedDispute.status === "resolved" ? (
                      <div className="rounded-2xl border border-[#DCD0F0] bg-[#F6F1FC] p-4 text-[#381C63]">
                        <div className="flex flex-wrap items-center justify-between gap-2">
                          <h3 className="inline-flex items-center gap-1.5 text-[14.5px] font-semibold text-[#4E2A84]">
                            <Shield className="h-4 w-4" aria-hidden="true" />
                            <span>Buy-U Admin Resolution</span>
                          </h3>
                          {selectedDispute.resolvedAt ? (
                            <time
                              dateTime={selectedDispute.resolvedAt}
                              className="tabular-price text-[11.5px] text-[#5B5668]"
                            >
                              {formatDisputeDate(selectedDispute.resolvedAt)} MYT
                            </time>
                          ) : null}
                        </div>

                        <p className="mt-2.5 text-[14px] font-bold text-[#14121A]">
                          {selectedDispute.resolutionType === "release_to_seller"
                            ? "Payment Released to Seller"
                            : selectedProjection.settlementLabel}
                        </p>

                        {selectedDispute.resolutionType ===
                        "release_to_seller" ? (
                          <p className="mt-1 text-[13px] leading-relaxed text-[#4A4656]">
                            {selectedProjection.currentSettlement
                              ? "This dispute is resolved and the applicable earnings hold has ended."
                              : "No refund was issued under this decision. Earnings from this order follow the settlement rules in effect when the decision was recorded."}
                          </p>
                        ) : selectedProjection.isRefundDecision ? (
                          <div className="mt-1.5 space-y-1 text-[12.5px] text-[#4A4656]">
                            {selectedDispute.refundAmountSen !== null ? (
                              <p className="tabular-price">
                                {selectedDispute.resolutionType === "full_refund"
                                  ? "Full refund"
                                  : "Partial refund"}{" "}
                                approved:{" "}
                                <strong className="text-[#14121A]">
                                  {formatCurrencySen(
                                    selectedDispute.refundAmountSen
                                  )}
                                </strong>
                              </p>
                            ) : null}
                            {selectedProjection.refundCompleted ? (
                              <>
                                <p className="tabular-price">
                                  Executed buyer refund:{" "}
                                  <strong>
                                    {selectedProjection.executedBuyerRefundSen !==
                                    null
                                      ? formatCurrencySen(
                                          selectedProjection.executedBuyerRefundSen
                                        )
                                      : "Unavailable"}
                                  </strong>
                                </p>
                                {selectedDispute.refund?.completedAt ? (
                                  <p className="tabular-price">
                                    Executed:{" "}
                                    {formatDisputeDate(
                                      selectedDispute.refund.completedAt
                                    )}{" "}
                                    MYT
                                  </p>
                                ) : null}
                                {selectedDispute.refundReference ? (
                                  <p className="break-words text-[12px]">
                                    Simulated refund reference:{" "}
                                    <span className="font-mono text-[#14121A]">
                                      {selectedDispute.refundReference}
                                    </span>
                                  </p>
                                ) : null}
                              </>
                            ) : null}
                          </div>
                        ) : null}

                        <p className="mt-3 whitespace-pre-wrap break-words rounded-xl bg-white/80 p-3 text-[13px] leading-relaxed text-[#14121A]">
                          {selectedDispute.resolutionExplanation ??
                            "No additional resolution explanation was recorded."}
                        </p>

                        {selectedProjection.currentSettlement &&
                        selectedDispute.disputeSettledAt ? (
                          <p className="tabular-price mt-2.5 text-[12px] font-semibold text-[#4E2A84]">
                            Protection Ended by Admin Resolution &middot;{" "}
                            {formatDisputeDate(selectedDispute.disputeSettledAt)}{" "}
                            MYT
                          </p>
                        ) : null}
                      </div>
                    ) : null}
                  </div>

                  {/* Conditional Seller Response Form (strictly buyer-reported Open / Under Review) */}
                  {selectedCanRespond ? (
                    <div className="space-y-3 rounded-2xl border border-[#E2E0EB] bg-[#FAF9FC] p-4">
                      <div>
                        <label
                          htmlFor={`seller-resp-${selectedDispute.id}`}
                          className="block text-[14.5px] font-semibold text-[#14121A]"
                        >
                          {selectedDispute.sellerResponse
                            ? "Update Your Explanation & Evidence"
                            : "Submit Your Explanation & Supporting Evidence"}
                        </label>
                        <p className="mt-0.5 text-[12.5px] text-[#5B5668]">
                          Only Buy-U admins can resolve disputes or release
                          frozen earnings. Provide clear facts and optional
                          supporting photos for review.
                        </p>
                        <textarea
                          id={`seller-resp-${selectedDispute.id}`}
                          rows={4}
                          maxLength={2000}
                          value={selectedDraft}
                          onChange={(e) => {
                            const id = selectedDispute.id;
                            const val = e.target.value;
                            setDraftById((prev) => ({ ...prev, [id]: val }));
                          }}
                          placeholder="Explain what happened with this order (10–2,000 characters)..."
                          className="mt-2.5 w-full rounded-xl border border-[#E2E0EB] bg-white px-3.5 py-2.5 text-[13.5px] text-[#14121A] focus:border-[#4E2A84] focus:outline-none"
                        />
                        <p className="tabular-price mt-1 text-right text-[11.5px] text-[#6B6779]">
                          {selectedDraft.trim().length} / 2,000 characters
                        </p>
                      </div>

                      {/* Keyed by dispute ID + case-scoped callbacks to prevent stale cross-case attachment */}
                      <DisputeEvidenceUploader
                        key={selectedDispute.id}
                        orderId={selectedDispute.orderId}
                        items={selectedUploaded}
                        onChange={(next) => {
                          const targetId = selectedDispute.id;
                          setEvidenceById((prev) => ({
                            ...prev,
                            [targetId]: next,
                          }));
                        }}
                        onBlockedChange={(value) => {
                          const targetId = selectedDispute.id;
                          if (value) blocked.current.add(targetId);
                          else blocked.current.delete(targetId);
                          setBlockedById(new Set(blocked.current));
                        }}
                        disabled={busyById.has(selectedDispute.id)}
                      />

                      {feedbackById[selectedDispute.id] ? (
                        <p
                          role={
                            feedbackById[selectedDispute.id]!.type === "success"
                              ? "status"
                              : "alert"
                          }
                          className={`flex items-center gap-1.5 text-[13px] font-semibold ${
                            feedbackById[selectedDispute.id]!.type === "success"
                              ? "text-[#027A48]"
                              : "text-[#B42318]"
                          }`}
                        >
                          {feedbackById[selectedDispute.id]!.type ===
                          "success" ? (
                            <CheckCircle2 className="h-4 w-4 shrink-0" />
                          ) : (
                            <AlertCircle className="h-4 w-4 shrink-0" />
                          )}
                          <span>{feedbackById[selectedDispute.id]!.text}</span>
                        </p>
                      ) : null}

                      <div className="flex justify-end">
                        <button
                          type="button"
                          disabled={
                            busyById.has(selectedDispute.id) ||
                            blockedById.has(selectedDispute.id) ||
                            selectedDraft.trim().length < 10
                          }
                          onClick={() => handleSubmitResponse(selectedDispute)}
                          className="bu-press inline-flex h-10 cursor-pointer items-center gap-2 rounded-xl bg-[#4E2A84] px-4 text-[13px] font-semibold text-white transition-colors hover:bg-[#381C63] disabled:cursor-not-allowed disabled:opacity-45"
                        >
                          {busyById.has(selectedDispute.id) ? (
                            <Loader2 className="h-4 w-4 animate-spin" />
                          ) : (
                            <CheckCircle2 className="h-4 w-4" />
                          )}
                          <span>Submit Response</span>
                        </button>
                      </div>
                    </div>
                  ) : null}
                </div>
              ) : null}

              {/* TAB 2: FINANCIAL SUMMARY */}
              {activeTab === "financial" ? (
                <div className="space-y-4">
                  <PaymentEarningsCard
                    dispute={selectedDispute}
                    projection={selectedProjection}
                    expanded
                  />

                  <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                    <div className="rounded-2xl border border-[#ECEAF2] bg-[#FAF9FC] p-4">
                      <h3 className="text-[14.5px] font-semibold text-[#14121A]">
                        Financial Settlement Status
                      </h3>
                      <span
                        className={`mt-2 inline-flex rounded-full px-2.5 py-1 text-[12px] font-semibold ${selectedProjection.settlementToneClass}`}
                      >
                        {selectedProjection.settlementLabel}
                      </span>
                      <p className="mt-2 text-[12.5px] leading-relaxed text-[#5B5668]">
                        {selectedProjection.earningsDisplay.label ===
                        "Earnings Hold Ended"
                          ? "The dispute and protection hold for this order has ended. Remaining withdrawable balance depends on any payout allocations tracked under Withdrawals."
                          : selectedProjection.earningsDisplay.label ===
                              "Earnings Frozen"
                            ? "Funds from this order remain frozen while the dispute or refund execution is unresolved."
                            : selectedProjection.earningsDisplay.label ===
                                "Fully Refunded"
                              ? "The full buyer refund has been executed and seller earnings for this order are RM 0.00."
                              : "Check Withdrawals or Order Details for current settlement eligibility."}
                      </p>
                    </div>

                    {/* Conditional Buyer Protection Box */}
                    {(() => {
                      const effectiveDeadline = getProtectionExpiresAt(
                        selectedDispute.completedAt,
                        selectedDispute.protectionExpiresAt,
                        selectedDispute.disputeSettledAt
                      );
                      const holdEnded = isEligibleForWithdrawalRelease(
                        selectedDispute.completedAt,
                        serverNow,
                        selectedDispute.protectionExpiresAt,
                        selectedDispute.disputeSettledAt
                      );
                      return (
                        <div className="rounded-2xl border border-[#ECEAF2] bg-[#FAF9FC] p-4">
                          <h3 className="text-[14.5px] font-semibold text-[#14121A]">
                            Buyer Protection
                          </h3>
                          {selectedProjection.currentSettlement &&
                          selectedDispute.disputeSettledAt ? (
                            <>
                              <p className="mt-1.5 text-[13px] font-semibold text-[#4E2A84]">
                                Protection Ended by Admin Resolution
                              </p>
                              <p className="tabular-price mt-1 text-[12.5px] text-[#5B5668]">
                                Settled{" "}
                                {formatDisputeDate(
                                  selectedDispute.disputeSettledAt
                                )}{" "}
                                MYT.
                              </p>
                            </>
                          ) : effectiveDeadline ? (
                            <>
                              <p className="mt-1.5 text-[13px] font-semibold text-[#14121A]">
                                {holdEnded
                                  ? "Protection Ended"
                                  : "Protection Active"}
                              </p>
                              <p className="tabular-price mt-1 text-[12.5px] text-[#5B5668]">
                                Stored deadline:{" "}
                                {formatDisputeDate(effectiveDeadline)} MYT.
                              </p>
                            </>
                          ) : (
                            <p className="mt-1.5 text-[12.5px] text-[#6B6779]">
                              Buyer protection starts after verified order
                              completion (or ends upon final administrative
                              settlement).
                            </p>
                          )}
                        </div>
                      );
                    })()}
                  </div>
                </div>
              ) : null}

              {/* TAB 3: EVIDENCE */}
              {activeTab === "evidence" ? (
                <div className="space-y-4">
                  {selectedEvidence.groups.length === 0 ? (
                    <div className="rounded-2xl border border-dashed border-[#E2E0EB] bg-[#FAF9FC] px-6 py-10 text-center">
                      <ImageIcon
                        className="mx-auto h-6 w-6 text-[#8A8599]"
                        aria-hidden="true"
                      />
                      <p className="mt-2 text-[14px] font-semibold text-[#14121A]">
                        No submitted evidence attachments
                      </p>
                      <p className="mt-1 text-[12.5px] text-[#6B6779]">
                        {selectedCanRespond
                          ? "You can attach up to 5 supporting photos inside the response form under Case Details."
                          : "No supporting photos were attached to this dispute."}
                      </p>
                    </div>
                  ) : (
                    selectedEvidence.groups.map((group) => (
                      <div
                        key={group.roleLabel}
                        className="rounded-2xl border border-[#ECEAF2] bg-white p-4"
                      >
                        <div className="flex items-center justify-between gap-2">
                          <h3 className="text-[14.5px] font-semibold text-[#14121A]">
                            {group.roleLabel} ({group.items.length})
                          </h3>
                          {group.submittedAt ? (
                            <span className="tabular-price text-[12px] text-[#6B6779]">
                              {formatDisputeDate(group.submittedAt)} MYT
                            </span>
                          ) : null}
                        </div>
                        <div className="mt-3 flex flex-wrap gap-2.5">
                          {group.items.map((ev, i) => (
                            <EvidenceThumbnailButton
                              key={ev.path}
                              evidence={ev}
                              label={`Photo ${i + 1}`}
                              onPreview={(item, lbl) =>
                                setPreviewEvidence({
                                  url: item.url,
                                  label: `${group.roleLabel} · ${lbl}`,
                                  failed: false,
                                })
                              }
                            />
                          ))}
                        </div>
                      </div>
                    ))
                  )}
                  <p className="text-[12px] text-[#6B6779]">
                    All evidence images are served via private participant-scoped
                    signed links.
                  </p>
                </div>
              ) : null}
            </div>
          )}
        </section>
      </div>

      {/* Authorized Private Evidence Preview Lightbox Modal */}
      {previewEvidence ? (
        <div
          role="dialog"
          aria-modal="true"
          aria-label={previewEvidence.label}
          className="fixed inset-0 z-50 flex items-center justify-center bg-[#14121A]/75 p-4 backdrop-blur-[2px]"
          onClick={() => setPreviewEvidence(null)}
        >
          <div
            className="anim-popover-in relative max-h-[90vh] w-full max-w-2xl overflow-hidden rounded-[20px] border border-[#E2E0EB] bg-white shadow-[0_16px_48px_rgba(20,18,26,0.28)]"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-center justify-between gap-3 border-b border-[#F0EEF3] px-4 py-3">
              <p className="truncate text-[14px] font-semibold text-[#14121A]">
                {previewEvidence.label}
              </p>
              <div className="flex items-center gap-2">
                <a
                  href={previewEvidence.url}
                  target="_blank"
                  rel="noreferrer"
                  className="inline-flex items-center gap-1 rounded-lg border border-[#E2E0EB] px-2.5 py-1 text-[12px] font-semibold text-[#4E2A84] hover:border-[#4E2A84]"
                >
                  <span>Open original</span>
                  <ExternalLink className="h-3 w-3" aria-hidden="true" />
                </a>
                <button
                  type="button"
                  onClick={() => setPreviewEvidence(null)}
                  aria-label="Close evidence preview"
                  className="rounded-lg p-1.5 text-[#5B5668] hover:bg-[#F0EEF3] hover:text-[#14121A]"
                >
                  <X className="h-4 w-4" aria-hidden="true" />
                </button>
              </div>
            </div>
            <div className="flex max-h-[75vh] items-center justify-center bg-[#FAF9FC] p-4">
              {previewEvidence.failed ? (
                <div className="py-10 text-center text-[13px] text-[#5B5668]">
                  <p className="font-semibold text-[#14121A]">
                    Evidence preview unavailable
                  </p>
                  <p className="mt-1">
                    The private signed link may have expired. Use &ldquo;Open
                    original&rdquo; to request a fresh authorized link.
                  </p>
                </div>
              ) : (
                // eslint-disable-next-line @next/next/no-img-element
                <img
                  src={previewEvidence.url}
                  alt={previewEvidence.label}
                  onError={() =>
                    setPreviewEvidence((prev) =>
                      prev ? { ...prev, failed: true } : null
                    )
                  }
                  className="max-h-[70vh] w-auto rounded-xl object-contain"
                />
              )}
            </div>
          </div>
        </div>
      ) : null}
    </div>
  );
}

function PaymentEarningsCard({
  dispute,
  projection,
  expanded = false,
}: {
  dispute: SellerDisputeItemView;
  projection: ReturnType<typeof buildSellerDisputeFinancialProjection>;
  expanded?: boolean;
}) {
  return (
    <div className="rounded-2xl border border-[#ECEAF2] bg-[#FAF9FC] p-4">
      <h3 className="text-[15px] font-semibold text-[#14121A]">
        Payment &amp; Earnings
      </h3>
      <dl className="mt-3 space-y-2 text-[13px]">
        <div className="flex items-center justify-between gap-3">
          <dt className="text-[#5B5668]">Original order subtotal</dt>
          <dd className="tabular-price shrink-0 whitespace-nowrap font-medium text-[#14121A]">
            {formatCurrencySen(projection.originalSubtotalSen)}
          </dd>
        </div>
        <div className="flex items-center justify-between gap-3">
          <dt className="text-[#5B5668]">Original platform commission</dt>
          <dd className="tabular-price shrink-0 whitespace-nowrap font-medium text-[#5B5668]">
            {projection.originalCommissionSen !== null
              ? `− ${formatCurrencySen(projection.originalCommissionSen)}`
              : "Unavailable"}
          </dd>
        </div>
        <div className="flex items-center justify-between gap-3 border-b border-[#E6E3EE] pb-2">
          <dt className="font-medium text-[#14121A]">Original seller earnings</dt>
          <dd className="tabular-price shrink-0 whitespace-nowrap font-semibold text-[#14121A]">
            {formatCurrencySen(projection.originalSellerNetSen)}
          </dd>
        </div>

        {projection.isRefundDecision ? (
          <>
            {projection.approvedRefundSen !== null &&
            (!projection.refundCompleted || expanded) ? (
              <div className="flex items-center justify-between gap-3">
                <dt className="text-[#5B5668]">Approved refund amount</dt>
                <dd className="tabular-price shrink-0 whitespace-nowrap font-medium text-[#14121A]">
                  {formatCurrencySen(projection.approvedRefundSen)}
                </dd>
              </div>
            ) : null}

            {projection.refundCompleted ? (
              <>
                <div className="flex items-center justify-between gap-3">
                  <dt className="text-[#5B5668]">
                    Buyer refund (
                    {dispute.resolutionType === "full_refund"
                      ? "full"
                      : "partial"}
                    )
                  </dt>
                  <dd className="tabular-price shrink-0 whitespace-nowrap font-medium text-[#B42318]">
                    {projection.executedBuyerRefundSen !== null
                      ? `− ${formatCurrencySen(projection.executedBuyerRefundSen)}`
                      : "Unavailable"}
                  </dd>
                </div>
                <div className="flex items-center justify-between gap-3">
                  <dt className="text-[#5B5668]">Commission reversal</dt>
                  <dd className="tabular-price shrink-0 whitespace-nowrap font-medium text-[#027A48]">
                    {projection.commissionReversalSen !== null
                      ? `+ ${formatCurrencySen(projection.commissionReversalSen)}`
                      : "Unavailable"}
                  </dd>
                </div>
                <div className="flex items-center justify-between gap-3">
                  <dt className="text-[#5B5668]">Seller deduction</dt>
                  <dd className="tabular-price shrink-0 whitespace-nowrap font-medium text-[#B42318]">
                    {projection.sellerDeductionSen !== null
                      ? `− ${formatCurrencySen(projection.sellerDeductionSen)}`
                      : "Unavailable"}
                  </dd>
                </div>
                {projection.adjustedCommissionSen !== null ? (
                  <div className="flex items-center justify-between gap-3">
                    <dt className="text-[#5B5668]">
                      Adjusted platform commission
                    </dt>
                    <dd className="tabular-price shrink-0 whitespace-nowrap font-medium text-[#14121A]">
                      {formatCurrencySen(projection.adjustedCommissionSen)}
                    </dd>
                  </div>
                ) : null}
              </>
            ) : (
              <p className="text-[12px] text-[#B54708]">
                Refund not yet executed — seller deduction is not posted and
                earnings remain frozen.
              </p>
            )}
          </>
        ) : null}
      </dl>

      {/* Highlighted Adjusted Seller Earnings Row */}
      <div className="mt-3 flex items-center justify-between gap-3 rounded-xl bg-[#EDE5F6] px-3.5 py-2.5">
        <span className="text-[13px] font-semibold text-[#381C63]">
          Adjusted seller earnings
        </span>
        <span className="tabular-price shrink-0 whitespace-nowrap text-[16px] font-bold text-[#4E2A84]">
          {projection.adjustedSellerNetSen !== null
            ? formatCurrencySen(projection.adjustedSellerNetSen)
            : "Unavailable"}
        </span>
      </div>
    </div>
  );
}
