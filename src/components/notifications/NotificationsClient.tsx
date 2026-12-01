"use client";

import { useRef, useState } from "react";
import { useRouter } from "next/navigation";
import Link from "next/link";
import {
  Bell,
  Check,
  CheckCheck,
  MessageCircle,
  Package,
  ShieldAlert,
  Star,
  Wallet,
} from "lucide-react";
import { readNotifications } from "@/lib/notifications-client";
import {
  formatNotificationTime,
  notificationPageHref,
  safeNotificationHref,
} from "@/lib/notifications";

export interface NotificationItem {
  id: string;
  kind: string;
  title: string;
  body: string;
  href: string | null;
  readAt: string | null;
  createdAt: string;
}

function formatDayGroup(iso: string): string {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return "";
  return new Intl.DateTimeFormat("en-MY", {
    timeZone: "Asia/Kuala_Lumpur",
    day: "numeric",
    month: "short",
    year: "numeric",
  }).format(d);
}

function formatTimeOnly(iso: string): string {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return formatNotificationTime(iso);
  return `${new Intl.DateTimeFormat("en-MY", {
    timeZone: "Asia/Kuala_Lumpur",
    hour: "numeric",
    minute: "2-digit",
    hour12: true,
  }).format(d)} MYT`;
}

function getNotificationIconMeta(kind: string): {
  Icon: React.ComponentType<{ className?: string; strokeWidth?: number }>;
  className: string;
} {
  const k = (kind || "").toLowerCase();
  if (
    k.includes("refund") ||
    k.includes("withdrawal") ||
    k.includes("funds") ||
    k.includes("payment") ||
    k.includes("financial")
  ) {
    return { Icon: Wallet, className: "bg-[#DDF5F2] text-[#008386]" };
  }
  if (
    k.includes("dispute") ||
    k.includes("moderated") ||
    k.includes("report")
  ) {
    return { Icon: ShieldAlert, className: "bg-[#EDE5F6] text-[#4E2A84]" };
  }
  if (k.includes("order")) {
    return { Icon: Package, className: "bg-[#ECFDF3] text-[#027A48]" };
  }
  if (k.includes("message") || k.includes("offer")) {
    return { Icon: MessageCircle, className: "bg-[#E4F0FC] text-[#1D70B8]" };
  }
  if (k.includes("review")) {
    return { Icon: Star, className: "bg-[#FEF3E6] text-[#B54708]" };
  }
  return { Icon: Bell, className: "bg-[#EDE5F6] text-[#4E2A84]" };
}

type NotificationTypeFilter = "all" | "orders" | "disputes" | "messages";

const TYPE_FILTER_OPTIONS: Array<{
  key: NotificationTypeFilter;
  label: string;
}> = [
  { key: "all", label: "All Types" },
  { key: "orders", label: "Orders & Refunds" },
  { key: "disputes", label: "Disputes" },
  { key: "messages", label: "Messages" },
];

function getNotificationCategory(
  kind: string
): Exclude<NotificationTypeFilter, "all"> | "other" {
  const k = (kind || "").toLowerCase();
  if (
    k.includes("dispute") ||
    k.includes("moderated") ||
    k.includes("report")
  ) {
    return "disputes";
  }
  if (k.includes("message") || k.includes("offer")) {
    return "messages";
  }
  if (
    k.includes("order") ||
    k.includes("refund") ||
    k.includes("payment") ||
    k.includes("withdrawal") ||
    k.includes("funds") ||
    k.includes("financial")
  ) {
    return "orders";
  }
  return "other";
}

export function NotificationsClient({
  items,
  unread,
  unreadCount,
  after,
  nextCursor,
}: {
  items: NotificationItem[] | null;
  unread: boolean;
  unreadCount: number | null;
  after?: string;
  nextCursor: string | null;
}) {
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [typeFilter, setTypeFilter] = useState<NotificationTypeFilter>("all");
  const pending = useRef(false);

  const visibleItems =
    items === null
      ? null
      : typeFilter === "all"
        ? items
        : items.filter((n) => getNotificationCategory(n.kind) === typeFilter);

  async function markRead(id: string | null, view = false) {
    if (pending.current) return;
    pending.current = true;
    setBusy(true);
    setError(null);
    try {
      const result = await readNotifications(id, view);
      if (!result.ok) {
        setError(result.message);
        return;
      }
      if (view && result.href) router.push(result.href);
      else {
        if (view) setError("The linked item is no longer available.");
        router.refresh();
      }
    } catch {
      setError("Could not update notifications. Try again.");
    } finally {
      pending.current = false;
      setBusy(false);
    }
  }

  return (
    <div className="space-y-4">
      {/* Header Row: Notifications + Mark All Read (No subtext) */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <p
          aria-hidden="true"
          className="text-[26px] font-bold leading-tight tracking-[-0.025em] text-[#14121A] sm:text-[28px]"
        >
          Notifications
        </p>

        <button
          type="button"
          disabled={busy || unreadCount === 0}
          onClick={() => markRead(null)}
          className="bu-press inline-flex cursor-pointer items-center gap-1.5 rounded-full border border-[#E2E0EB] bg-white px-4 py-1.5 text-xs font-semibold text-[#4E2A84] shadow-[0_1px_3px_rgba(20,18,26,0.03)] transition-colors hover:border-[#4E2A84] hover:bg-[#FAF7FE] disabled:cursor-not-allowed disabled:opacity-45"
        >
          <CheckCheck className="h-3.5 w-3.5" aria-hidden="true" />
          <span>Mark All Read</span>
        </button>
      </div>

      {/* Filter Pill Bar: All | Unread (N) | Divider | Type Pills */}
      <div
        role="navigation"
        aria-label="Filter notifications"
        className="flex flex-wrap items-center gap-2"
      >
        <Link
          href="/notifications"
          aria-current={!unread ? "page" : undefined}
          className={`bu-press rounded-full px-3.5 py-1.5 text-xs font-semibold transition-colors duration-150 ${
            !unread
              ? "bg-[#4E2A84] text-white shadow-[0_1px_4px_rgba(78,42,132,0.22)]"
              : "border border-[#E2E0EB] bg-white text-[#4A4656] hover:border-[#4E2A84]/40 hover:text-[#14121A]"
          }`}
        >
          All
        </Link>
        <Link
          href={notificationPageHref(true)}
          aria-current={unread ? "page" : undefined}
          className={`bu-press tabular-price rounded-full px-3.5 py-1.5 text-xs font-semibold transition-colors duration-150 ${
            unread
              ? "bg-[#4E2A84] text-white shadow-[0_1px_4px_rgba(78,42,132,0.22)]"
              : "border border-[#E2E0EB] bg-white text-[#4A4656] hover:border-[#4E2A84]/40 hover:text-[#14121A]"
          }`}
        >
          Unread{unreadCount === null ? "" : ` (${unreadCount})`}
        </Link>

        <span
          className="mx-1 hidden h-4 w-px bg-[#D8D4E4] sm:inline-block"
          aria-hidden="true"
        />

        {TYPE_FILTER_OPTIONS.map((opt) => {
          const isActive = typeFilter === opt.key;
          return (
            <button
              key={opt.key}
              type="button"
              aria-pressed={isActive}
              onClick={() => setTypeFilter(opt.key)}
              className={`bu-press cursor-pointer rounded-full px-3.5 py-1.5 text-xs transition-colors duration-150 ${
                isActive
                  ? "bg-[#EDE5F6] font-semibold text-[#4E2A84]"
                  : "border border-[#E2E0EB] bg-white font-medium text-[#5B5668] hover:border-[#4E2A84]/40 hover:text-[#14121A]"
              }`}
            >
              {opt.label}
            </button>
          );
        })}
      </div>

      {error ? (
        <p
          role="alert"
          className="rounded-xl border border-[#FECDCA] bg-[#FEF2F2] px-4 py-2.5 text-sm font-semibold text-[#B42318]"
        >
          {error}
        </p>
      ) : null}

      {items === null || unreadCount === null ? (
        <p
          role="alert"
          className="rounded-xl border border-[#FECDCA] bg-[#FEF2F2] px-4 py-2.5 text-sm text-[#B42318]"
        >
          {items === null
            ? "Notifications are unavailable."
            : "The unread total is unavailable."}{" "}
          <button
            type="button"
            className="cursor-pointer font-semibold underline"
            onClick={() => router.refresh()}
          >
            Retry
          </button>
        </p>
      ) : null}

      {/* Unified Grouped Inbox Card (Concept A) with Fixed Right-Aligned View + Tick Buttons (Concept B) */}
      {visibleItems === null ? null : visibleItems.length === 0 ? (
        <div className="rounded-[20px] border border-[#E2E0EB] bg-white p-12 text-center shadow-[0_2px_10px_rgba(20,18,26,0.04)]">
          <div className="mx-auto flex h-11 w-11 items-center justify-center rounded-2xl bg-[#F4F1FA] text-[#4E2A84]">
            <Bell className="h-5 w-5" aria-hidden="true" />
          </div>
          <p className="mt-3 text-sm font-bold text-[#14121A]">
            {typeFilter === "all" ? "All caught up" : "No matching notifications"}
          </p>
          <p className="mt-1 text-xs text-[#6B6779]">
            {typeFilter === "all"
              ? "No notifications in this view."
              : "No notifications of this type on the current page."}
          </p>
          {typeFilter !== "all" ? (
            <button
              type="button"
              onClick={() => setTypeFilter("all")}
              className="mt-3 cursor-pointer rounded-full bg-[#EDE5F6] px-4 py-1.5 text-xs font-semibold text-[#4E2A84] transition-colors hover:bg-[#4E2A84] hover:text-white"
            >
              Show All Types
            </button>
          ) : null}
        </div>
      ) : (
        <div className="overflow-hidden rounded-[20px] border border-[#E2E0EB] bg-white shadow-[0_2px_10px_rgba(20,18,26,0.04)]">
          {visibleItems.map((n, idx) => {
            const isUnread = !n.readAt;
            const dayGroup = formatDayGroup(n.createdAt);
            const prevItem = idx > 0 ? visibleItems[idx - 1] : undefined;
            const prevDayGroup = prevItem ? formatDayGroup(prevItem.createdAt) : "";
            const showDayHeader = Boolean(dayGroup) && dayGroup !== prevDayGroup;
            const { Icon, className: iconClass } = getNotificationIconMeta(
              n.kind
            );
            const hasLink = Boolean(safeNotificationHref(n.href));

            const isLast = idx === visibleItems.length - 1;

            return (
              <div key={n.id}>
                {showDayHeader ? (
                  <div className="border-b border-[#E2E0EB] bg-[#F4F2F8] px-4 py-2 text-[11px] font-semibold uppercase tracking-[0.06em] text-[#5B5668] sm:px-5">
                    {dayGroup}
                  </div>
                ) : null}

                <div
                  className={`flex items-start justify-between gap-3 px-4 py-3.5 transition-colors sm:items-center sm:gap-4 sm:px-5 ${
                    isLast ? "" : "border-b border-[#E2E0EB]"
                  } ${
                    isUnread
                      ? "bg-[#FAF7FE]/85 hover:bg-[#F5EEFD]/70"
                      : "bg-white hover:bg-[#FAF9FC]"
                  }`}
                >
                  <div className="flex min-w-0 flex-1 items-start gap-3">
                    <div className="relative mt-0.5 shrink-0">
                      <span
                        className={`flex h-9 w-9 items-center justify-center rounded-xl ${iconClass}`}
                      >
                        <Icon className="h-4 w-4" strokeWidth={1.9} />
                      </span>
                      {isUnread ? (
                        <span
                          aria-label="Unread"
                          className="absolute -top-0.5 -left-0.5 h-2.5 w-2.5 rounded-full bg-[#4E2A84] ring-2 ring-white"
                        />
                      ) : null}
                    </div>

                    <div className="min-w-0 flex-1">
                      <div className="flex flex-wrap items-baseline gap-x-2 gap-y-0.5">
                        <p
                          className={`text-[14px] leading-snug ${
                            isUnread
                              ? "font-bold text-[#14121A]"
                              : "font-semibold text-[#2E2A38]"
                          }`}
                        >
                          {n.title}
                        </p>
                        <time
                          dateTime={n.createdAt}
                          title={formatNotificationTime(n.createdAt)}
                          className="tabular-price text-[11.5px] text-[#7A7588]"
                        >
                          {formatTimeOnly(n.createdAt)}
                        </time>
                      </div>
                      <p className="mt-0.5 text-[13px] leading-[1.45] text-[#4A4656]">
                        {n.body}
                      </p>
                    </div>
                  </div>

                  {/* Fixed right-aligned action zone (Concept B View + Tick style) */}
                  <div className="flex shrink-0 items-center gap-2 pt-0.5 sm:pt-0">
                    {hasLink ? (
                      <button
                        type="button"
                        disabled={busy}
                        onClick={() => markRead(n.id, true)}
                        className={`bu-press cursor-pointer rounded-xl px-3.5 py-1.5 text-xs font-semibold transition-colors disabled:cursor-not-allowed disabled:opacity-50 ${
                          isUnread
                            ? "bg-[#4E2A84] text-white shadow-[0_2px_6px_rgba(78,42,132,0.20)] hover:bg-[#381C63]"
                            : "border border-[#E2E0EB] bg-white text-[#4E2A84] hover:border-[#4E2A84] hover:bg-[#FAF7FE]"
                        }`}
                      >
                        View
                      </button>
                    ) : null}

                    {isUnread ? (
                      <button
                        type="button"
                        disabled={busy}
                        onClick={() => markRead(n.id)}
                        aria-label="Mark as read"
                        title="Mark as read"
                        className="bu-press flex h-8 w-8 cursor-pointer items-center justify-center rounded-xl border border-[#E2E0EB] bg-[#FAF9FC] text-[#4A4656] transition-colors hover:border-[#4E2A84] hover:bg-white hover:text-[#4E2A84] disabled:cursor-not-allowed disabled:opacity-50"
                      >
                        <Check
                          className="h-3.5 w-3.5"
                          strokeWidth={2.3}
                          aria-hidden="true"
                        />
                      </button>
                    ) : (
                      <span
                        className="hidden h-8 w-8 shrink-0 sm:inline-block"
                        aria-hidden="true"
                      />
                    )}
                  </div>
                </div>
              </div>
            );
          })}
        </div>
      )}

      {(after || nextCursor) && (
        <nav
          aria-label="Notification pages"
          className="flex items-center justify-between pt-1 text-sm font-semibold text-[#4E2A84]"
        >
          <div>
            {after ? (
              <Link
                href={notificationPageHref(unread)}
                className="inline-flex items-center rounded-full border border-[#E2E0EB] bg-white px-4 py-1.5 text-xs font-semibold text-[#4E2A84] hover:border-[#4E2A84]"
              >
                ← Newest notifications
              </Link>
            ) : null}
          </div>
          <div>
            {nextCursor ? (
              <Link
                href={notificationPageHref(unread, nextCursor)}
                className="inline-flex items-center rounded-full border border-[#E2E0EB] bg-white px-4 py-1.5 text-xs font-semibold text-[#4E2A84] hover:border-[#4E2A84]"
              >
                Older notifications →
              </Link>
            ) : null}
          </div>
        </nav>
      )}
    </div>
  );
}
