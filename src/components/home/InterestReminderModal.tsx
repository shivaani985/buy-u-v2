"use client";

import { useEffect, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { Sparkles, X } from "lucide-react";

export const INTEREST_REMINDER_DESTINATION = "/account#interests";

export function getInterestReminderStorageKey(userId: string): string {
  return `buyu:interest-reminder:v1:${userId}`;
}

export function isInterestReminderDismissed(
  userId: string,
  storage?: Pick<Storage, "getItem"> | null
): boolean {
  try {
    const store = storage === undefined ? window.localStorage : storage;
    if (!store) return false;
    return store.getItem(getInterestReminderStorageKey(userId)) === "dismissed";
  } catch {
    return false;
  }
}

export function markInterestReminderDismissed(
  userId: string,
  storage?: Pick<Storage, "setItem"> | null
): boolean {
  try {
    const store = storage === undefined ? window.localStorage : storage;
    if (!store) return false;
    store.setItem(getInterestReminderStorageKey(userId), "dismissed");
    return true;
  } catch {
    return false;
  }
}

interface InterestReminderModalProps {
  userId: string;
}

// UI: INTEREST PERSONALISATION REMINDER — Compact modal directing members without saved interests to My Account -> My Interests
export function InterestReminderModal({ userId }: InterestReminderModalProps) {
  const router = useRouter();
  const [isOpen, setIsOpen] = useState(false);
  // Prevents reopening within the same page visit even when browser storage is unavailable.
  const dismissedInVisitRef = useRef(false);
  const dialogRef = useRef<HTMLDivElement | null>(null);
  const previousFocusRef = useRef<HTMLElement | null>(null);

  useEffect(() => {
    if (dismissedInVisitRef.current) return;
    if (isInterestReminderDismissed(userId)) return;
    const frame = window.requestAnimationFrame(() => {
      if (!dismissedInVisitRef.current) {
        setIsOpen(true);
      }
    });
    return () => window.cancelAnimationFrame(frame);
  }, [userId]);

  const dismissReminder = () => {
    dismissedInVisitRef.current = true;
    markInterestReminderDismissed(userId);
    setIsOpen(false);
  };

  const handleSetInterests = () => {
    dismissReminder();
    router.push(INTEREST_REMINDER_DESTINATION);
  };

  // Lock background scroll and trap keyboard focus while the reminder is open.
  useEffect(() => {
    if (!isOpen) return;
    previousFocusRef.current =
      document.activeElement instanceof HTMLElement ? document.activeElement : null;
    const prevOverflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";

    const firstFocusable = dialogRef.current?.querySelector<HTMLElement>(
      'button:not([disabled]), [href], [tabindex]:not([tabindex="-1"])'
    );
    firstFocusable?.focus();

    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        event.preventDefault();
        dismissedInVisitRef.current = true;
        markInterestReminderDismissed(userId);
        setIsOpen(false);
        return;
      }
      if (event.key !== "Tab" || !dialogRef.current) return;
      const focusables = Array.from(
        dialogRef.current.querySelectorAll<HTMLElement>(
          'button:not([disabled]), [href], [tabindex]:not([tabindex="-1"])'
        )
      );
      const first = focusables[0];
      const last = focusables[focusables.length - 1];
      if (!first || !last) return;
      if (event.shiftKey && document.activeElement === first) {
        event.preventDefault();
        last.focus();
      } else if (!event.shiftKey && document.activeElement === last) {
        event.preventDefault();
        first.focus();
      }
    };

    document.addEventListener("keydown", handleKeyDown);
    return () => {
      document.removeEventListener("keydown", handleKeyDown);
      document.body.style.overflow = prevOverflow;
      previousFocusRef.current?.focus();
    };
  }, [isOpen, userId]);

  if (!isOpen) return null;

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-[#14121A]/45 px-4 py-4 backdrop-blur-[3px]">
      <div
        ref={dialogRef}
        role="dialog"
        aria-modal="true"
        aria-labelledby="interest-reminder-title"
        aria-describedby="interest-reminder-desc"
        className="relative w-full max-w-[400px] rounded-[20px] border border-[#E6E3EE] bg-white px-5 pt-6 pb-5 text-center shadow-[0_24px_60px_rgba(20,18,26,0.22)] sm:px-6 sm:pt-7 sm:pb-[22px]"
      >
        <button
          type="button"
          onClick={dismissReminder}
          aria-label="Close interest reminder"
          className="absolute top-3.5 right-3.5 grid h-8 w-8 cursor-pointer place-items-center rounded-full text-[#6B6779] transition-colors hover:bg-[#F3F1F8] hover:text-[#14121A] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#4E2A84]"
        >
          <X className="h-[18px] w-[18px]" aria-hidden="true" />
        </button>

        <div
          className="mx-auto mb-3.5 grid h-[52px] w-[52px] place-items-center rounded-full bg-[#F2ECFA] text-[#4E2A84]"
          aria-hidden="true"
        >
          <Sparkles className="h-6 w-6" strokeWidth={1.85} />
        </div>

        <h2
          id="interest-reminder-title"
          className="text-[20px] leading-[1.25] font-extrabold tracking-[-0.02em] text-[#14121A]"
        >
          Make Buy-U yours.
        </h2>

        <p
          id="interest-reminder-desc"
          className="mx-auto mt-2 max-w-[32ch] text-[13.5px] leading-[1.5] text-[#5B5668]"
        >
          Tell us what you&apos;re interested in to discover products and services
          that match your preferences.
        </p>

        <div className="mt-5 flex flex-col gap-2">
          <button
            type="button"
            onClick={handleSetInterests}
            className="bu-press inline-flex min-h-[44px] w-full cursor-pointer items-center justify-center rounded-[12px] bg-[#4E2A84] px-4 text-[14px] font-bold text-white transition-colors hover:bg-[#381C63] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#4E2A84]"
          >
            Set my interests
          </button>

          <button
            type="button"
            onClick={dismissReminder}
            className="inline-flex min-h-[40px] w-full cursor-pointer items-center justify-center rounded-[12px] px-4 text-[13.5px] font-semibold text-[#5B5668] transition-colors hover:bg-[#F4F2F8] hover:text-[#14121A] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#4E2A84]"
          >
            Maybe later
          </button>
        </div>

        <p className="mt-3 text-[12px] leading-[1.4] text-[#767185]">
          You can update your interests anytime in My Account.
        </p>
      </div>
    </div>
  );
}
