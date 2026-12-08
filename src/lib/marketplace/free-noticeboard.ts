import type { BuyerEligibilityResult } from "@/lib/buyer/validation";
import type { AuthSessionSummary } from "@/types/marketplace";

const FREE_UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
function isUuid(value: string | null | undefined): boolean {
  return typeof value === "string" && FREE_UUID_RE.test(value.trim());
}

export const FREE_PHOTO_LIMIT = 5;
export const FREE_PHOTO_BYTES = 5 * 1024 * 1024;
export const FREE_PHOTO_TYPES = { "image/jpeg": "jpg", "image/png": "png", "image/webp": "webp" } as const;
export const FREE_NOTICE_EMPTY_KIND = "free_notice_empty";
const FREE_NOTICE_EMPTY_PREFIX = "free-notice-empty:";

export interface FreeNoticeInput {
  title: string;
  description: string;
  pickupLocation: string;
  imagePaths: string[];
}

export function validateNoticeboardPost(input: FreeNoticeInput) {
  if (typeof input?.title !== "string" || typeof input.description !== "string" ||
      typeof input.pickupLocation !== "string" || !Array.isArray(input.imagePaths) ||
      input.imagePaths.some((path) => typeof path !== "string")) return "Check the item details and photos.";
  const title = input.title.trim();
  const description = input.description.trim();
  const pickupLocation = input.pickupLocation.trim();
  if (title.length < 5 || title.length > 100) return "Item name must be 5 to 100 characters.";
  if (description.length > 2000) return "Description can be up to 2,000 characters.";
  if (pickupLocation.length < 5 || pickupLocation.length > 500) return "Enter a pickup location of 5 to 500 characters.";
  if (!input.imagePaths.length || input.imagePaths.length > FREE_PHOTO_LIMIT) return "Add 1 to 5 photos.";
  if (new Set(input.imagePaths).size !== input.imagePaths.length) return "Remove duplicate photos.";
  return null;
}

export function getNoticeboardStatus(post: { status: string; expiresAt: string }, now: number) {
  if (post.status === "hidden") return "Moderated";
  if (post.status === "closed") return "Removed";
  return Date.parse(post.expiresAt) > now ? "Active" : "Expired";
}

export function matchesNoticeboardSearch(
  post: { title: string; description: string; pickupLocation: string | null },
  search: string,
) {
  const term = search.trim().toLowerCase();
  return [post.title, post.description, post.pickupLocation].some((part) => part?.toLowerCase().includes(term));
}

export function freeNoticePhotoHref(id: string, index: number) {
  return `/api/free-items/photo?post=${encodeURIComponent(id)}&index=${index}`;
}

export function freeNoticeEmptyDedupeKey(postId: string, reporterId: string): string {
  return `${FREE_NOTICE_EMPTY_PREFIX}${postId}:${reporterId}`;
}

export function parseFreeNoticeEmptyDedupeKey(dedupeKey: string, reporterId: string): string | null {
  const suffix = `:${reporterId}`;
  if (!dedupeKey.startsWith(FREE_NOTICE_EMPTY_PREFIX) || !dedupeKey.endsWith(suffix)) return null;
  const postId = dedupeKey.slice(FREE_NOTICE_EMPTY_PREFIX.length, -suffix.length);
  return postId.length > 0 ? postId : null;
}

export function buildFreeNoticeEmptyNotification(input: {
  postId: string;
  postTitle: string;
  reporterDisplayName: string;
}) {
  const reporter = input.reporterDisplayName.trim() || "A campus member";
  const title = input.postTitle.trim() || "Free item post";
  return {
    kind: FREE_NOTICE_EMPTY_KIND,
    title: "All items reported collected",
    body: `${reporter} reported that no items remain from your Free Items post, '${title}'. Please check and update its availability.`,
    href: `/free-items?post=${encodeURIComponent(input.postId)}`,
  };
}

export interface FreeNoticeAvailabilityRecord {
  id: string;
  contributor_id: string;
  title: string;
  status: string;
  expires_at: string;
  pickup_location: string | null;
}

export function validateFreeNoticeAvailabilityReport(input: {
  postId: string;
  acknowledged: boolean;
  eligibility: BuyerEligibilityResult;
  notice: FreeNoticeAvailabilityRecord | null;
  nowMs: number;
}): { ok: true } | { ok: false; message: string } {
  if (!isUuid(input.postId)) {
    return { ok: false, message: "Invalid free item reference." };
  }
  if (!input.eligibility.eligible || !input.eligibility.userId) {
    return { ok: false, message: input.eligibility.reason || "An eligible UMS account is required." };
  }
  if (input.acknowledged !== true) {
    return { ok: false, message: "Confirm that no items remain before notifying the donor." };
  }
  if (
    !input.notice ||
    input.notice.status !== "active" ||
    !input.notice.pickup_location?.trim() ||
    !(Date.parse(input.notice.expires_at) > input.nowMs)
  ) {
    return { ok: false, message: "This free item post is no longer available." };
  }
  if (input.notice.contributor_id === input.eligibility.userId) {
    return { ok: false, message: "You cannot notify yourself on your own Free Items post." };
  }
  return { ok: true };
}

export const FREE_EMPTY_RATE_WINDOW_MS = 10 * 60 * 1000;
export const FREE_EMPTY_RATE_LIMIT = 10;

export function takeFreeEmptyRateLimitSlot(
  usageLog: Map<string, number[]>,
  userId: string,
  nowMs: number,
  windowMs = FREE_EMPTY_RATE_WINDOW_MS,
  limit = FREE_EMPTY_RATE_LIMIT,
): boolean {
  const recent = (usageLog.get(userId) ?? []).filter((ts) => nowMs - ts < windowMs);
  if (recent.length >= limit) {
    usageLog.set(userId, recent);
    return false;
  }
  recent.push(nowMs);
  usageLog.set(userId, recent);
  return true;
}

export type NotifyFreeNoticeSession = Pick<
  AuthSessionSummary,
  "isAuthenticated" | "isEmailVerified" | "isActiveMember" | "profile"
>;

export interface NotifyFreeNoticeEmptyDeps {
  getSession: () => Promise<NotifyFreeNoticeSession>;
  evaluateEligibility: (session: NotifyFreeNoticeSession) => BuyerEligibilityResult;
  fetchNotice: (postId: string) => Promise<FreeNoticeAvailabilityRecord | null>;
  insertNotification: (row: {
    user_id: string;
    kind: string;
    title: string;
    body: string;
    href: string;
    dedupe_key: string;
  }) => Promise<{ code?: string; message?: string } | null>;
  checkRateLimit: (userId: string, nowMs: number) => boolean;
  revalidate?: () => void;
  now?: () => number;
}

export interface NotifyFreeNoticeEmptyResult {
  ok: boolean;
  alreadyNotified: boolean;
  message: string;
}

export async function executeNotifyFreeNoticeEmpty(
  input: { id: string; acknowledged: boolean },
  deps: NotifyFreeNoticeEmptyDeps,
): Promise<NotifyFreeNoticeEmptyResult> {
  const nowMs = deps.now ? deps.now() : Date.now();
  const session = await deps.getSession();
  const eligibility = deps.evaluateEligibility(session);

  if (!eligibility.eligible || !eligibility.userId) {
    return {
      ok: false,
      alreadyNotified: false,
      message: eligibility.reason || "An eligible UMS account is required.",
    };
  }

  if (!deps.checkRateLimit(eligibility.userId, nowMs)) {
    return {
      ok: false,
      alreadyNotified: false,
      message: "Too many notifications sent recently. Please try again later.",
    };
  }

  const notice = isUuid(input.id) ? await deps.fetchNotice(input.id) : null;
  const check = validateFreeNoticeAvailabilityReport({
    postId: input.id,
    acknowledged: input.acknowledged,
    eligibility,
    notice,
    nowMs,
  });
  if (!check.ok) {
    return { ok: false, alreadyNotified: false, message: check.message };
  }

  // Safe after validateFreeNoticeAvailabilityReport succeeded
  const activeNotice = notice!;
  const reporterDisplayName =
    session.profile?.display_name?.trim() ||
    session.profile?.full_name?.trim() ||
    "A campus member";
  const payload = buildFreeNoticeEmptyNotification({
    postId: activeNotice.id,
    postTitle: activeNotice.title,
    reporterDisplayName,
  });

  const insertError = await deps.insertNotification({
    user_id: activeNotice.contributor_id,
    kind: payload.kind,
    title: payload.title,
    body: payload.body,
    href: payload.href,
    dedupe_key: freeNoticeEmptyDedupeKey(activeNotice.id, eligibility.userId),
  });

  if (insertError) {
    if (insertError.code === "23505") {
      return {
        ok: false,
        alreadyNotified: true,
        message: "You have already notified the donor for this post.",
      };
    }
    return {
      ok: false,
      alreadyNotified: false,
      message: "Could not notify the donor right now. Please try again.",
    };
  }

  deps.revalidate?.();
  return {
    ok: true,
    alreadyNotified: true,
    message: "Donor notified successfully.",
  };
}
