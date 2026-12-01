import { isValidUuid } from "@/lib/disputes/validation";

export const NOTIFICATION_PAGE_SIZE = 30;
export const NOTIFICATIONS_READ_EVENT = "buyu:notifications-read";
export const NOTIFICATION_COUNTS_EVENT = "buyu:notification-counts";

export function parseNotificationCursor(value: unknown) {
  if (typeof value !== "string") return null;
  const [time, id, extra] = value.split("|");
  if (extra !== undefined || !time || !id || !isValidUuid(id) ||
      !/^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d(?:\.\d{1,6})?(?:Z|[+-]\d\d:\d\d)$/.test(time) ||
      !Number.isFinite(Date.parse(time))) return null;
  return { time, id };
}

export function notificationPageHref(unread: boolean, cursor?: string) {
  const params = new URLSearchParams();
  if (unread) params.set("filter", "unread");
  if (cursor) params.set("after", cursor);
  return params.size ? "/notifications?" + params : "/notifications";
}

export function safeNotificationHref(href: string | null) {
  if (!href || !/^\/(?![/\\])/.test(href) || /[\\\u0000-\u001f\u007f]/.test(href)) return null;
  return href;
}

export function formatNotificationTime(iso: string) {
  const date = new Date(iso);
  if (!Number.isFinite(date.getTime())) return "Time unavailable";
  return new Intl.DateTimeFormat("en-MY", {
    timeZone: "Asia/Kuala_Lumpur", dateStyle: "medium", timeStyle: "short",
  }).format(date) + " MYT";
}
