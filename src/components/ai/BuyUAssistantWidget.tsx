"use client";

import { Fragment, useEffect, useRef, useState } from "react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { Minus, RotateCcw, Send, X } from "lucide-react";
import { MemberAvatar } from "@/components/shared/MemberAvatar";
import { parseChatMarkdown, type ChatInlineToken } from "@/lib/ai/chat-markdown";
import { VERIFIED_BUYU_ROUTES } from "@/lib/ai/knowledge";

export interface BuyUAssistantWidgetProps {
  /** Whether the authenticated member is an active verified UMS student eligible to sell. */
  canSell?: boolean;
  /** Authenticated member display name for MemberAvatar initials fallback (never sent to AI). */
  userName?: string;
  /** Verified /api/member-avatar/[id]?v=... URL from shared profile data (never sent to AI). */
  userAvatarSrc?: string | null;
}

interface ChatMessage {
  id: string;
  role: "user" | "assistant";
  content: string;
}

// UI: YUBI CHAT BUTTON & PANEL — Floating Yubi AI help assistant (/images/yubi/yubi-avatar.jpg)
const YUBI_AVATAR_SRC = "/images/yubi/yubi-avatar.jpg";

const WELCOME_MESSAGE =
  "Hi! I'm **Yubi**, your campus marketplace companion. How can I help you today?";

const STUDENT_SUGGESTIONS = [
  "How do I sell?",
  "About BU Points",
  "Payments & refunds",
] as const;

const MEMBER_SUGGESTIONS = [
  "How do I buy?",
  "About BU Points",
  "Payments & refunds",
] as const;

const EXCLUDED_PREFIXES = [
  "/login",
  "/register",
  "/forgot-password",
  "/reset-password",
  "/auth",
  "/admin",
  "/checkout",
  "/orders/return",
  "/messages",
];

const VERIFIED_ROUTE_SET = new Set<string>(VERIFIED_BUYU_ROUTES);

function YubiAvatar({ sizeClass, alt = "Yubi" }: { sizeClass: string; alt?: string }) {
  return (
    <span
      className={`inline-block shrink-0 overflow-hidden rounded-full bg-[#E9E0FA] ${sizeClass}`}
    >
      {/* eslint-disable-next-line @next/next/no-img-element */}
      <img
        src={YUBI_AVATAR_SRC}
        alt={alt}
        className="h-full w-full scale-[1.04] object-cover"
      />
    </span>
  );
}

function renderInlineTokens(tokens: ChatInlineToken[], keyPrefix: string) {
  return tokens.map((token, idx) => {
    const key = `${keyPrefix}-${idx}`;
    if (token.type === "bold") {
      return (
        <strong key={key} className="font-semibold text-[#1D1D1F]">
          {renderInlineTokens(token.tokens, key)}
        </strong>
      );
    }
    if (token.type === "link") {
      return (
        <Link
          key={key}
          href={token.href}
          className="rounded-sm font-semibold text-[#4E2A84] hover:text-[#1D70B8] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#4E2A84]"
        >
          {token.label.replace(/^\//, "")}
        </Link>
      );
    }
    return <Fragment key={key}>{token.value}</Fragment>;
  });
}

function renderAssistantMessage(text: string) {
  const blocks = parseChatMarkdown(text, VERIFIED_ROUTE_SET);
  if (blocks.length === 0) return text;
  return (
    <div className="space-y-1.5 break-words [overflow-wrap:anywhere]">
      {blocks.map((block, idx) => {
        const key = `b-${idx}`;
        if (block.type === "heading") {
          return (
            <p key={key} className="pt-0.5 text-[13.5px] font-semibold leading-snug text-[#1D1D1F]">
              {renderInlineTokens(block.tokens, key)}
            </p>
          );
        }
        if (block.type === "ul") {
          return (
            <ul key={key} className="list-disc space-y-1 pl-4 marker:text-[#4E2A84]/75">
              {block.items.map((item, itemIdx) => (
                <li key={`${key}-${itemIdx}`} className="pl-0.5">
                  {renderInlineTokens(item, `${key}-${itemIdx}`)}
                </li>
              ))}
            </ul>
          );
        }
        if (block.type === "ol") {
          return (
            <ol key={key} className="list-decimal space-y-1 pl-4 marker:font-semibold marker:text-[#4E2A84]">
              {block.items.map((item, itemIdx) => (
                <li key={`${key}-${itemIdx}`} className="pl-0.5">
                  {renderInlineTokens(item, `${key}-${itemIdx}`)}
                </li>
              ))}
            </ol>
          );
        }
        return <p key={key}>{renderInlineTokens(block.tokens, key)}</p>;
      })}
    </div>
  );
}

export function BuyUAssistantWidget({
  canSell = false,
  userName = "User",
  userAvatarSrc = null,
}: BuyUAssistantWidgetProps) {
  const pathname = usePathname() ?? "/";
  const [open, setOpen] = useState(false);
  const [minimised, setMinimised] = useState(false);
  const [messages, setMessages] = useState<ChatMessage[]>([]);
  const [draft, setDraft] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const scrollRef = useRef<HTMLDivElement | null>(null);
  const isNearBottomRef = useRef(true);
  const inputRef = useRef<HTMLInputElement | null>(null);
  const launcherRef = useRef<HTMLButtonElement | null>(null);
  const nextMsgIdRef = useRef(1);

  const isExcluded = EXCLUDED_PREFIXES.some(
    (prefix) => pathname === prefix || pathname.startsWith(`${prefix}/`)
  );
  const isPanelVisible = open && !minimised;
  const suggestions = canSell ? STUDENT_SUGGESTIONS : MEMBER_SUGGESTIONS;

  function handleConversationScroll() {
    const el = scrollRef.current;
    if (!el) return;
    isNearBottomRef.current = el.scrollHeight - el.scrollTop - el.clientHeight < 64;
  }

  useEffect(() => {
    const el = scrollRef.current;
    if (el && isNearBottomRef.current) {
      el.scrollTop = el.scrollHeight;
    }
  }, [messages, busy, isPanelVisible]);

  useEffect(() => {
    if (isPanelVisible) {
      inputRef.current?.focus();
    }
  }, [isPanelVisible]);

  useEffect(() => {
    if (!isPanelVisible) return;
    function onKeyDown(e: KeyboardEvent) {
      if (e.key === "Escape") {
        setMinimised(true);
        requestAnimationFrame(() => launcherRef.current?.focus());
      }
    }
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [isPanelVisible]);

  if (isExcluded) return null;

  async function sendQuestion(text: string) {
    const clean = text.trim();
    if (!clean || busy) return;
    isNearBottomRef.current = true;
    setError(null);
    const userMsg: ChatMessage = { id: `u-${nextMsgIdRef.current++}`, role: "user", content: clean };
    const nextHistory = [...messages, userMsg];
    setMessages(nextHistory);
    setDraft("");
    setBusy(true);

    try {
      const res = await fetch("/api/ai/help-chat", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          messages: nextHistory.slice(-10).map((m) => ({ role: m.role, content: m.content })),
        }),
      });
      const data = (await res.json().catch(() => ({}))) as {
        ok?: boolean;
        reply?: string;
        error?: string;
      };
      if (!res.ok || !data.ok || !data.reply) {
        setError(data.error ?? "Yubi could not reply right now. Please try again.");
        return;
      }
      setMessages((prev) => [
        ...prev,
        { id: `a-${nextMsgIdRef.current++}`, role: "assistant", content: data.reply! },
      ]);
    } catch {
      setError("Network error while contacting Yubi.");
    } finally {
      setBusy(false);
    }
  }

  function handleReset() {
    setMessages([]);
    setError(null);
    inputRef.current?.focus();
  }

  if (!isPanelVisible) {
    return (
      <button
        ref={launcherRef}
        type="button"
        onClick={() => {
          setOpen(true);
          setMinimised(false);
        }}
        aria-label="Ask Yubi"
        title="Ask Yubi"
        className="fixed bottom-5 right-5 z-40 grid h-[52px] w-[52px] place-items-center overflow-hidden rounded-full border-2 border-[#4E2A84]/25 bg-[#E9E0FA] shadow-[0_6px_20px_rgba(78,42,132,0.24)] transition-shadow hover:border-[#4E2A84]/50 hover:shadow-[0_8px_24px_rgba(78,42,132,0.34)] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#4E2A84] sm:h-14 sm:w-14"
      >
        <YubiAvatar sizeClass="h-full w-full" alt="" />
      </button>
    );
  }

  return (
    <section
      aria-label="Yubi — Buy-U AI Assistant"
      className="fixed bottom-3 right-3 z-40 flex h-[min(calc(100dvh-1.5rem),500px)] w-[min(calc(100vw-1.5rem),356px)] flex-col overflow-hidden rounded-2xl border border-[#E5E5EA] bg-white shadow-[0_14px_38px_rgba(29,29,31,0.16)] sm:bottom-5 sm:right-5"
    >
      {/* Header */}
      <header className="flex shrink-0 items-center justify-between gap-2 bg-[#4E2A84] px-3.5 py-2 text-white">
        <div className="flex min-w-0 items-center gap-2.5">
          <YubiAvatar sizeClass="h-9 w-9 ring-2 ring-white/25" alt="Yubi" />
          <div className="min-w-0">
            <h2 className="truncate text-[15px] font-bold leading-tight tracking-[-0.01em]">
              Yubi
            </h2>
            <p className="truncate text-[11.5px] leading-tight text-white/85">Buy-U AI Assistant</p>
          </div>
        </div>
        <div className="flex shrink-0 items-center gap-0.5">
          {messages.length > 0 ? (
            <button
              type="button"
              onClick={handleReset}
              aria-label="Reset conversation"
              title="Reset conversation"
              className="group relative grid h-8 w-8 place-items-center rounded-lg text-white/85 transition-colors hover:bg-white/15 hover:text-white focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-white"
            >
              <RotateCcw className="h-3.5 w-3.5" aria-hidden="true" />
              <span
                role="tooltip"
                className="pointer-events-none absolute right-0 top-full z-10 mt-1.5 whitespace-nowrap rounded-md bg-[#1D1D1F] px-2 py-0.5 text-[11px] font-medium text-white opacity-0 shadow-sm group-hover:opacity-100 group-focus-visible:opacity-100 motion-safe:transition-opacity"
              >
                Reset conversation
              </span>
            </button>
          ) : null}
          <button
            type="button"
            onClick={() => {
              setMinimised(true);
              requestAnimationFrame(() => launcherRef.current?.focus());
            }}
            aria-label="Minimise Yubi"
            title="Minimise"
            className="group relative grid h-8 w-8 place-items-center rounded-lg text-white/85 transition-colors hover:bg-white/15 hover:text-white focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-white"
          >
            <Minus className="h-4 w-4" aria-hidden="true" />
            <span
              role="tooltip"
              className="pointer-events-none absolute right-0 top-full z-10 mt-1.5 whitespace-nowrap rounded-md bg-[#1D1D1F] px-2 py-0.5 text-[11px] font-medium text-white opacity-0 shadow-sm group-hover:opacity-100 group-focus-visible:opacity-100 motion-safe:transition-opacity"
            >
              Minimise
            </span>
          </button>
          <button
            type="button"
            onClick={() => {
              setOpen(false);
              setMinimised(false);
              requestAnimationFrame(() => launcherRef.current?.focus());
            }}
            aria-label="Close Yubi"
            title="Close"
            className="group relative grid h-8 w-8 place-items-center rounded-lg text-white/85 transition-colors hover:bg-white/15 hover:text-white focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-white"
          >
            <X className="h-4 w-4" aria-hidden="true" />
            <span
              role="tooltip"
              className="pointer-events-none absolute right-0 top-full z-10 mt-1.5 whitespace-nowrap rounded-md bg-[#1D1D1F] px-2 py-0.5 text-[11px] font-medium text-white opacity-0 shadow-sm group-hover:opacity-100 group-focus-visible:opacity-100 motion-safe:transition-opacity"
            >
              Close
            </span>
          </button>
        </div>
      </header>

      {/* Scrollable conversation */}
      <div
        ref={scrollRef}
        onScroll={handleConversationScroll}
        className="yubi-scroll flex-1 space-y-2.5 overflow-y-auto bg-white px-3.5 py-3"
      >
        {/* Welcome message */}
        <div className="flex items-start gap-2">
          <YubiAvatar sizeClass="mt-0.5 h-8 w-8" alt="Yubi" />
          <div className="min-w-0 max-w-[84%]">
            <p className="mb-0.5 text-xs font-semibold text-[#1D1D1F]">Yubi</p>
            <div className="rounded-2xl rounded-tl-md bg-[#EFEAF8] px-3.5 py-2.5 text-[14px] leading-[1.48] text-[#1D1D1F]">
              {renderAssistantMessage(WELCOME_MESSAGE)}
            </div>
          </div>
        </div>

        {/* Initial suggested questions (max 3, hidden once conversation starts) */}
        {messages.length === 0 ? (
          <div className="flex flex-wrap gap-1.5 pl-10" aria-label="Suggested questions">
            {suggestions.map((q) => (
              <button
                key={q}
                type="button"
                disabled={busy}
                onClick={() => void sendQuestion(q)}
                className="rounded-full border border-[#DDD2EE] bg-white px-3 py-1.5 text-xs font-medium text-[#4E2A84] transition-colors hover:border-[#4E2A84] hover:bg-[#F3EEF9] focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-[#4E2A84] disabled:opacity-50"
              >
                {q}
              </button>
            ))}
          </div>
        ) : null}

        {/* Conversation turns */}
        {messages.map((m) =>
          m.role === "assistant" ? (
            <div key={m.id} className="flex items-start gap-2">
              <YubiAvatar sizeClass="mt-0.5 h-8 w-8" alt="Yubi" />
              <div className="min-w-0 max-w-[84%]">
                <p className="mb-0.5 text-xs font-semibold text-[#1D1D1F]">Yubi</p>
                <div className="rounded-2xl rounded-tl-md bg-[#EFEAF8] px-3.5 py-2.5 text-[14px] leading-[1.48] text-[#1D1D1F]">
                  {renderAssistantMessage(m.content)}
                </div>
              </div>
            </div>
          ) : (
            <div key={m.id} className="flex items-start justify-end gap-2">
              <div className="flex min-w-0 max-w-[82%] flex-col items-end">
                <p className="mb-0.5 text-xs font-semibold text-[#1D1D1F]">You</p>
                <div className="min-w-0 break-words whitespace-pre-wrap rounded-2xl rounded-tr-md border border-[#E5E5EA] bg-white px-3.5 py-2.5 text-[14px] leading-[1.48] text-[#1D1D1F]">
                  {m.content}
                </div>
              </div>
              <MemberAvatar
                name={userName}
                src={userAvatarSrc}
                className="mt-5 size-7 text-[11px]"
              />
            </div>
          )
        )}

        {busy ? (
          <div className="flex items-start gap-2" role="status" aria-live="polite">
            <YubiAvatar sizeClass="mt-0.5 h-8 w-8" alt="Yubi" />
            <div className="min-w-0">
              <p className="mb-0.5 text-xs font-semibold text-[#1D1D1F]">Yubi</p>
              <div className="inline-flex items-center gap-1.5 rounded-2xl rounded-tl-md bg-[#EFEAF8] px-3.5 py-3">
                <span className="h-1.5 w-1.5 rounded-full bg-[#4E2A84]/55 motion-safe:animate-pulse" style={{ animationDelay: "0ms" }} />
                <span className="h-1.5 w-1.5 rounded-full bg-[#4E2A84]/55 motion-safe:animate-pulse" style={{ animationDelay: "150ms" }} />
                <span className="h-1.5 w-1.5 rounded-full bg-[#4E2A84]/55 motion-safe:animate-pulse" style={{ animationDelay: "300ms" }} />
                <span className="sr-only">Yubi is typing</span>
              </div>
            </div>
          </div>
        ) : null}

        {error ? (
          <p
            role="alert"
            className="rounded-xl border border-[#F5C2C0] bg-[#FFF8F8] p-2.5 text-xs text-[#B42318]"
          >
            {error}
          </p>
        ) : null}
      </div>

      {/* Composer & disclaimer footer */}
      <form
        onSubmit={(e) => {
          e.preventDefault();
          void sendQuestion(draft);
        }}
        className="shrink-0 border-t border-[#EFEFF4] bg-white px-3.5 pb-2.5 pt-2.5"
      >
        <div className="flex items-center gap-2">
          <input
            ref={inputRef}
            type="text"
            value={draft}
            onChange={(e) => setDraft(e.target.value)}
            maxLength={600}
            placeholder="Ask Yubi about Buy-U..."
            aria-label="Ask Yubi about Buy-U"
            className="min-h-10 flex-1 rounded-full border border-[#E5E5EA] bg-white px-4 text-[14px] text-[#1D1D1F] placeholder:text-[#6E6E73] focus:border-[#4E2A84] focus:outline-none"
          />
          <button
            type="submit"
            disabled={busy || !draft.trim()}
            aria-label="Send message"
            className="grid h-10 w-10 shrink-0 place-items-center rounded-full bg-[#4E2A84] text-white transition-colors hover:bg-[#3A1E66] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#4E2A84] disabled:opacity-45"
          >
            <Send className="h-4 w-4" aria-hidden="true" />
          </button>
        </div>
        <p className="mt-1.5 text-center text-[11px] leading-snug text-[#6E6E73]">
          Yubi may make mistakes. No access to private orders or balances.
        </p>
      </form>
    </section>
  );
}
