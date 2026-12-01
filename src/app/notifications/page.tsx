import type { Metadata } from "next";
import Link from "next/link";
import { NOTIFICATION_PAGE_SIZE, parseNotificationCursor } from "@/lib/notifications";
import {
  NotificationsClient,
  type NotificationItem,
} from "@/components/notifications/NotificationsClient";
import {
  createSupabaseServerClient,
  getSessionSummary,
} from "@/lib/supabase/server";

export const metadata: Metadata = {
  title: "Notifications",
  description: "Your Buy-U orders, services, donations, reviews, and financial alerts.",
};

export const dynamic = "force-dynamic";

export default async function NotificationsPage({ searchParams }: {
  searchParams: Promise<{ filter?: string; after?: string }>;
}) {
  const params = await searchParams;
  const unread = params.filter === "unread";
  const cursor = parseNotificationCursor(params.after);
  const session = await getSessionSummary();
  if (!session.isAuthenticated || !session.profile?.id) {
    return (
      <div className="mx-auto max-w-lg px-4 py-12 text-center">
        <h1 className="text-xl font-extrabold text-[#14121A]">Sign in required</h1>
        <Link href="/login?next=/notifications" className="mt-4 inline-block rounded-xl bg-[#4E2A84] px-4 py-2 text-xs font-bold text-white">
          Sign In
        </Link>
      </div>
    );
  }

  const supabase = await createSupabaseServerClient();
  let items: NotificationItem[] | null = null;
  let unreadCount: number | null = null;
  let nextCursor: string | null = null;
  if (supabase) {
    let page = supabase
      .from("notifications")
      .select("id,kind,title,body,href,read_at,created_at")
      .eq("user_id", session.profile.id)
      .order("created_at", { ascending: false })
      .order("id", { ascending: false })
      .limit(NOTIFICATION_PAGE_SIZE + 1);
    if (unread) page = page.is("read_at", null);
    if (cursor) {
      page = page.or(`created_at.lt.${cursor.time},and(created_at.eq.${cursor.time},id.lt.${cursor.id})`);
    }
    const [pageResult, countResult] = await Promise.allSettled([
      page,
      supabase.from("notifications").select("id", { count: "exact", head: true })
        .eq("user_id", session.profile.id).is("read_at", null),
    ]);
    if (countResult.status === "fulfilled" && !countResult.value.error) unreadCount = countResult.value.count;
    if (pageResult.status === "fulfilled" && !pageResult.value.error) {
      const rows = pageResult.value.data ?? [];
      const shown = rows.slice(0, NOTIFICATION_PAGE_SIZE);
      items = shown.map((r) => ({
        id: r.id, kind: r.kind, title: r.title, body: r.body,
        href: r.href, readAt: r.read_at, createdAt: r.created_at,
      }));
      const last = shown.at(-1);
      if (last && rows.length > shown.length) nextCursor = last.created_at + "|" + last.id;
    }
  }

  return (
    <div className="mx-auto w-full max-w-[960px] px-4 py-6 sm:px-6 lg:px-8">
      <h1 className="sr-only">Notifications</h1>
      <NotificationsClient items={items} unread={unread} unreadCount={unreadCount} after={params.after} nextCursor={nextCursor} />
    </div>
  );
}
