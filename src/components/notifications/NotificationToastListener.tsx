"use client";

import { useEffect, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import {
  Bell,
  MessageCircle,
  Package,
  ShieldAlert,
  Star,
  Wallet,
  X,
} from "lucide-react";
import { getSupabaseBrowserClient } from "@/lib/supabase/client";
import { readNotifications } from "@/lib/notifications-client";

interface IncomingNotification {
  id: string;
  kind: string;
  title: string;
  body: string;
}

interface NotificationToastListenerProps {
  userId: string | null;
}

const AUTO_DISSOLVE_MS = 6000;
const EXIT_ANIMATION_MS = 240;

function getToastVisual(kind: string) {
  const k = kind.toLowerCase();
  if (
    k.includes("refund") ||
    k.includes("withdraw") ||
    k.includes("fund") ||
    k.includes("payment") ||
    k.includes("financial")
  ) {
    return { Icon: Wallet, tone: "bg-[#DDF5F2] text-[#008386]" };
  }
  if (k.includes("dispute") || k.includes("moderat") || k.includes("report")) {
    return { Icon: ShieldAlert, tone: "bg-[#FEF2F2] text-[#B42318]" };
  }
  if (k.includes("order")) {
    return { Icon: Package, tone: "bg-[#EDE5F6] text-[#4E2A84]" };
  }
  if (k.includes("message") || k.includes("offer")) {
    return { Icon: MessageCircle, tone: "bg-[#E4F0FC] text-[#14538A]" };
  }
  if (k.includes("review")) {
    return { Icon: Star, tone: "bg-[#FEF3E6] text-[#B54708]" };
  }
  return { Icon: Bell, tone: "bg-[#EDE5F6] text-[#4E2A84]" };
}

export function NotificationToastListener({
  userId,
}: NotificationToastListenerProps) {
  const router = useRouter();
  const [toast, setToast] = useState<IncomingNotification | null>(null);
  const [viewError, setViewError] = useState<string | null>(null);
  const [viewBusy, setViewBusy] = useState(false);
  const [dissolving, setDissolving] = useState(false);
  const [paused, setPaused] = useState(false);
  const seenIdsRef = useRef<Set<string>>(new Set());
  const dissolveTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const removeTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const viewPending = useRef(false);
  const currentToastId = useRef<string | null>(null);

  function clearTimers() {
    if (dissolveTimerRef.current) {
      clearTimeout(dissolveTimerRef.current);
      dissolveTimerRef.current = null;
    }
    if (removeTimerRef.current) {
      clearTimeout(removeTimerRef.current);
      removeTimerRef.current = null;
    }
  }

  function dismissNow() {
    currentToastId.current = null;
    clearTimers();
    setDissolving(true);
    removeTimerRef.current = setTimeout(() => {
      setToast(null);
      setDissolving(false);
    }, EXIT_ANIMATION_MS);
  }

  async function viewNotification() {
    if (!toast || viewPending.current) return;
    const { id } = toast;
    viewPending.current = true;
    setViewBusy(true);
    setViewError(null);
    try {
      const result = await readNotifications(id, true);
      if (id !== currentToastId.current) return;
      if (!result.ok) {
        setViewError(result.message);
        return;
      }
      if (!result.href) {
        setViewError("The linked item is no longer available.");
        return;
      }
      dismissNow();
      router.push(result.href);
    } finally {
      viewPending.current = false;
      setViewBusy(false);
    }
  }

  // Subscribe strictly to new INSERT notifications for this authenticated user only
  useEffect(() => {
    seenIdsRef.current.clear();

    if (!userId) return;
    const supabase = getSupabaseBrowserClient();
    if (!supabase) return;

    let disposed = false;
    let channel: ReturnType<typeof supabase.channel> | null = null;

    async function subscribe() {
      if (!supabase || !userId) return;
      const {
        data: { session },
      } = await supabase.auth.getSession();
      if (disposed) return;

      // Strictly verify browser session matches the server-resolved userId
      if (!session?.user?.id || session.user.id !== userId) return;
      if (session.access_token) {
        supabase.realtime.setAuth(session.access_token);
      }

      channel = supabase
        .channel(`live-notif-toast-${userId}`)
        .on(
          "postgres_changes",
          {
            event: "INSERT",
            schema: "public",
            table: "notifications",
            filter: `user_id=eq.${userId}`,
          },
          (payload) => {
            if (disposed) return;
            const row = payload.new as
              | {
                  id?: unknown;
                  user_id?: unknown;
                  kind?: unknown;
                  title?: unknown;
                  body?: unknown;
                  read_at?: unknown;
                }
              | undefined;
            if (!row || row.user_id !== userId) return;
            if (row.read_at) return;

            const id = typeof row.id === "string" ? row.id : "";
            const kind = typeof row.kind === "string" ? row.kind : "";
            const title =
              typeof row.title === "string" && row.title.trim()
                ? row.title.trim()
                : "New notification";
            const body = typeof row.body === "string" ? row.body.trim() : "";

            if (!id || seenIdsRef.current.has(id)) return;
            seenIdsRef.current.add(id);

            clearTimers();
            setDissolving(false);
            setViewError(null);
            currentToastId.current = id;
            setToast({
              id,
              kind,
              title,
              body,
            });
          }
        )
        .subscribe();
    }

    void subscribe();

    return () => {
      disposed = true;
      clearTimers();
      currentToastId.current = null;
      setToast(null);
      setDissolving(false);
      if (channel) void supabase.removeChannel(channel);
    };
  }, [userId]);

  // Auto-dissolve timer (pauses while hovered or focused)
  useEffect(() => {
    if (!toast || paused || viewBusy || viewError) {
      clearTimers();
      return;
    }

    dissolveTimerRef.current = setTimeout(() => {
      setDissolving(true);
      removeTimerRef.current = setTimeout(() => {
        currentToastId.current = null;
        setToast(null);
        setDissolving(false);
      }, EXIT_ANIMATION_MS);
    }, AUTO_DISSOLVE_MS);

    return () => clearTimers();
  }, [toast, paused, viewBusy, viewError]);

  if (!userId || !toast) return null;

  const { Icon, tone } = getToastVisual(toast.kind);

  return (
    <div
      role="status"
      aria-live="polite"
      onMouseEnter={() => setPaused(true)}
      onMouseLeave={() => setPaused(false)}
      onFocus={() => setPaused(true)}
      onBlur={() => setPaused(false)}
      className={`fixed top-20 right-4 z-50 w-[min(360px,calc(100vw-2rem))] rounded-[16px] border border-[#E2E0EB] bg-white p-3.5 shadow-[0_12px_32px_rgba(20,18,26,0.12)] transition-[opacity,transform] duration-200 ease-[cubic-bezier(0.23,1,0.32,1)] motion-reduce:transition-none sm:right-5 ${
        dissolving
          ? "pointer-events-none -translate-y-1 opacity-0"
          : "translate-y-0 opacity-100"
      }`}
    >
      <div className="flex items-start gap-3">
        <div
          className={`flex h-9 w-9 shrink-0 items-center justify-center rounded-xl ${tone}`}
          aria-hidden="true"
        >
          <Icon className="h-4 w-4" strokeWidth={2} />
        </div>

        <div className="min-w-0 flex-1">
          <div className="flex items-start justify-between gap-2">
            <button
              type="button"
              disabled={viewBusy}
              onClick={viewNotification}
              className="min-w-0 flex-1 cursor-pointer text-left focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#4E2A84] disabled:cursor-wait"
            >
              <p className="line-clamp-1 text-[13.5px] font-semibold text-[#14121A]">
                {toast.title}
              </p>
              {toast.body ? (
                <p className="mt-0.5 line-clamp-2 text-[12.5px] leading-snug text-[#4A4656]">
                  {toast.body}
                </p>
              ) : null}
            </button>
            <button
              type="button"
              onClick={dismissNow}
              aria-label="Dismiss notification"
              className="-mt-0.5 -mr-1 flex h-7 w-7 shrink-0 cursor-pointer items-center justify-center rounded-lg text-[#7A7589] transition-colors hover:bg-[#F0EEF3] hover:text-[#14121A] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#4E2A84]"
            >
              <X className="h-3.5 w-3.5" aria-hidden="true" />
            </button>
          </div>

          {viewError ? (
            <p role="alert" className="mt-2 text-xs font-medium text-[#B42318]">
              {viewError}
            </p>
          ) : null}
          <div className="mt-2.5 flex justify-end">
            <button
              type="button"
              disabled={viewBusy}
              onClick={viewNotification}
              className="bu-press inline-flex h-8 cursor-pointer items-center rounded-xl bg-[#4E2A84] px-3.5 text-[12.5px] font-semibold text-white transition-colors hover:bg-[#381C63] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#4E2A84] disabled:opacity-50"
            >
              View
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
