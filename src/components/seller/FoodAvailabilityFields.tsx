"use client";

import { useState } from "react";
import type { FoodTerms } from "@/lib/food";

function malaysiaInput(value?: string | null) {
  if (!value) return "";
  return new Date(Date.parse(value) + 8 * 3600000).toISOString().slice(0, 16);
}

export function FoodAvailabilityFields({
  initial,
  locked = false,
  typeLocked = false,
  onModeChange,
}: {
  initial?: FoodTerms;
  locked?: boolean;
  typeLocked?: boolean;
  onModeChange?: (mode: "ready" | "pre_order") => void;
}) {
  const [mode, setMode] = useState<"ready" | "pre_order">(
    initial?.availabilityMode === "pre_order" ? "pre_order" : "ready"
  );
  const start = malaysiaInput(initial?.pickupWindowStart);
  const end = malaysiaInput(initial?.pickupWindowEnd);
  const [packagedAcknowledged, setPackagedAcknowledged] = useState(
    Boolean(initial?.packagedAcknowledged)
  );
  const [schedule, setSchedule] = useState({
    cutoff: malaysiaInput(initial?.preorderCloseAt),
    date: start.slice(0, 10),
    start: start.slice(11),
    end: end.slice(11),
  });

  function selectMode(next: "ready" | "pre_order") {
    setMode(next);
    onModeChange?.(next);
  }

  const input =
    "mt-1.5 h-11 w-full rounded-xl border border-[#E2E0EB] bg-white px-3 text-sm text-[#14121A] transition-colors focus:border-[#4E2A84] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#4E2A84] read-only:bg-[#F4F3F8] read-only:text-[#6B6779]";

  return (
    <fieldset className="space-y-3.5 rounded-2xl border border-[#E2E0EB] bg-[#FAF9FC] p-4 sm:col-span-2">
      <legend className="px-1.5 text-[13.5px] font-semibold text-[#14121A]">
        Food Availability
      </legend>
      <input type="hidden" name="availabilityMode" value={mode} />

      <div className="grid gap-2.5 sm:grid-cols-2">
        {(
          [
            {
              value: "ready",
              label: "Packaged Food",
              detail:
                "Shelf-stable packaged food available for immediate purchase.",
            },
            {
              value: "pre_order",
              label: "Pre-order Food",
              detail: "Freshly prepared food for scheduled collection.",
            },
          ] as const
        ).map((option) => (
          <label
            key={option.value}
            className={`flex cursor-pointer gap-2.5 rounded-xl border bg-white p-3.5 transition-colors ${
              mode === option.value
                ? "border-[#4E2A84] bg-[#F7F3FC]/60 ring-1 ring-[#4E2A84]/15"
                : "border-[#E2E0EB] hover:border-[#4E2A84]/40"
            } ${locked || typeLocked ? "cursor-not-allowed opacity-75" : ""}`}
          >
            <input
              type="radio"
              name="foodAvailabilityChoice"
              checked={mode === option.value}
              disabled={locked || typeLocked}
              onChange={() => selectMode(option.value)}
              className="mt-1 accent-[#4E2A84]"
            />
            <span>
              <span className="block text-[13.5px] font-semibold text-[#14121A]">
                {option.label}
              </span>
              <span className="mt-0.5 block text-xs leading-relaxed text-[#5B5668]">
                {option.detail}
              </span>
            </span>
          </label>
        ))}
      </div>

      {mode === "ready" ? (
        <div className="space-y-1.5">
          <label className="flex cursor-pointer items-start gap-2.5 text-[13px] leading-snug text-[#14121A]">
            <input
              type="checkbox"
              name="packagedFoodAcknowledged"
              checked={packagedAcknowledged}
              onChange={(event) =>
                setPackagedAcknowledged(event.target.checked)
              }
              className="mt-0.5 h-4 w-4 rounded accent-[#4E2A84]"
            />
            <span>
              I confirm this product is commercially packaged, shelf-stable and
              within its labelled expiry or best-before date.
            </span>
          </label>
          <p className="pl-6 text-xs text-[#6B6779]">
            Freshly prepared and perishable food must use Pre-order Food.
          </p>
        </div>
      ) : (
        <div className="grid gap-3 text-xs font-semibold text-[#4A4656] sm:grid-cols-2 lg:grid-cols-4">
          <label>
            Order cutoff (MYT)
            <input
              name="preorderCloseAt"
              type="datetime-local"
              readOnly={locked}
              value={schedule.cutoff}
              onChange={(event) =>
                setSchedule({ ...schedule, cutoff: event.target.value })
              }
              className={input}
            />
          </label>
          <label>
            Collection date
            <input
              name="collectionDate"
              type="date"
              readOnly={locked}
              value={schedule.date}
              onChange={(event) =>
                setSchedule({ ...schedule, date: event.target.value })
              }
              className={input}
            />
          </label>
          <label>
            Collection start
            <input
              name="collectionStart"
              type="time"
              readOnly={locked}
              value={schedule.start}
              onChange={(event) =>
                setSchedule({ ...schedule, start: event.target.value })
              }
              className={input}
            />
          </label>
          <label>
            Collection end
            <input
              name="collectionEnd"
              type="time"
              readOnly={locked}
              value={schedule.end}
              onChange={(event) =>
                setSchedule({ ...schedule, end: event.target.value })
              }
              className={input}
            />
          </label>
        </div>
      )}

      {mode === "pre_order" ? (
        <p className="text-xs text-[#5B5668]">
          {locked
            ? "This schedule is locked."
            : "Quantity is the number of portions you can prepare."}{" "}
          Create a new listing for another event.
        </p>
      ) : null}
    </fieldset>
  );
}
