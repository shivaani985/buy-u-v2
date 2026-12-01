"use client";

import { useEffect, useId, useRef, useState, useTransition } from "react";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { BarChart3, Check, ChevronDown } from "lucide-react";
import type { SalesRange } from "@/lib/seller/financials";
import type { OverviewChartPoint } from "@/lib/seller/overview-data";

interface SalesPerformanceChartProps {
  points: OverviewChartPoint[];
  range: SalesRange;
  unavailable?: boolean;
}

const RANGE_OPTIONS: Array<{ value: SalesRange; label: string }> = [
  { value: "7d", label: "Last 7 days" },
  { value: "30d", label: "Last 30 days" },
  { value: "all", label: "All time" },
];

export function SalesPerformanceChart({
  points,
  range,
  unavailable = false,
}: SalesPerformanceChartProps) {
  const router = useRouter();
  const pathname = usePathname();
  const searchParams = useSearchParams();
  const [isPending, startTransition] = useTransition();
  const [hoveredIdx, setHoveredIdx] = useState<number | null>(null);
  const [menuOpen, setMenuOpen] = useState(false);
  const dropdownRef = useRef<HTMLDivElement>(null);
  const gradientId = useId();

  useEffect(() => {
    if (!menuOpen) return;
    function onKeyDown(e: KeyboardEvent) {
      if (e.key === "Escape") setMenuOpen(false);
    }
    function onClickOutside(e: MouseEvent) {
      if (dropdownRef.current && !dropdownRef.current.contains(e.target as Node)) {
        setMenuOpen(false);
      }
    }
    window.addEventListener("keydown", onKeyDown);
    document.addEventListener("mousedown", onClickOutside);
    return () => {
      window.removeEventListener("keydown", onKeyDown);
      document.removeEventListener("mousedown", onClickOutside);
    };
  }, [menuOpen]);

  function handleRangeChange(next: SalesRange) {
    setMenuOpen(false);
    const params = new URLSearchParams(searchParams.toString());
    if (next === "7d") {
      params.delete("range");
    } else {
      params.set("range", next);
    }
    const qs = params.toString();
    startTransition(() => {
      router.replace(qs ? `${pathname}?${qs}` : pathname, { scroll: false });
    });
  }

  const hasSales = points.some((p) => p.orders > 0);
  const maxRm = Math.max(...points.map((p) => p.netSalesSen / 100), 10);
  const yStep =
    maxRm <= 40
      ? 10
      : maxRm <= 100
        ? 25
        : maxRm <= 200
          ? 50
          : Math.ceil(maxRm / 4 / 50) * 50;
  const yMax = Math.max(yStep * 4, Math.ceil(maxRm / yStep) * yStep);
  const yTicks = [0, yMax * 0.25, yMax * 0.5, yMax * 0.75, yMax];

  const width = 680;
  const height = 220;
  const padLeft = 44;
  const padRight = 18;
  const padTop = 18;
  const padBottom = 30;
  const plotW = width - padLeft - padRight;
  const plotH = height - padTop - padBottom;

  const coords = points.map((pt, idx) => {
    const x =
      points.length > 1
        ? padLeft + (idx / (points.length - 1)) * plotW
        : padLeft + plotW / 2;
    const rm = pt.netSalesSen / 100;
    const y = padTop + plotH - (rm / yMax) * plotH;
    return { x, y, pt, rm };
  });

  const linePath = coords
    .map((c, i) => `${i === 0 ? "M" : "L"} ${c.x.toFixed(1)} ${c.y.toFixed(1)}`)
    .join(" ");

  const areaPath =
    coords.length > 0
      ? `${linePath} L ${coords[coords.length - 1]!.x.toFixed(1)} ${(
          padTop + plotH
        ).toFixed(1)} L ${coords[0]!.x.toFixed(1)} ${(padTop + plotH).toFixed(
          1
        )} Z`
      : "";

  const labelStep =
    points.length <= 8 ? 1 : points.length <= 16 ? 2 : Math.ceil(points.length / 7);

  const activePoint =
    hoveredIdx !== null && coords[hoveredIdx] ? coords[hoveredIdx] : null;

  const activeRangeLabel =
    RANGE_OPTIONS.find((o) => o.value === range)?.label ?? "Last 7 days";

  return (
    <section
      aria-labelledby="sales-performance-heading"
      className="rounded-[18px] border border-[#ECEAF2] bg-white p-5 shadow-[0_2px_8px_rgba(20,18,26,0.04)]"
    >
      {/* Header Row */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-2">
          <BarChart3
            className="h-[18px] w-[18px] text-[#4E2A84]"
            strokeWidth={1.9}
            aria-hidden="true"
          />
          <h2
            id="sales-performance-heading"
            className="text-[16px] font-semibold tracking-[-0.01em] text-[#14121A]"
          >
            Sales performance
          </h2>
        </div>

        <div className="relative" ref={dropdownRef}>
          <button
            type="button"
            disabled={isPending}
            aria-haspopup="listbox"
            aria-expanded={menuOpen}
            aria-label="Sales reporting period"
            onClick={() => setMenuOpen((prev) => !prev)}
            className="bu-press inline-flex h-9 cursor-pointer items-center gap-2 rounded-xl border border-[#E2E0EB] bg-[#FAF9FC] px-3.5 text-[13px] font-medium text-[#14121A] transition-colors hover:border-[#4E2A84]/40 hover:bg-white disabled:opacity-60"
          >
            <span>{activeRangeLabel}</span>
            <ChevronDown
              className={`h-4 w-4 text-[#6B6779] transition-transform duration-150 ${
                menuOpen ? "rotate-180" : ""
              }`}
              aria-hidden="true"
            />
          </button>

          {menuOpen ? (
            <ul
              role="listbox"
              aria-label="Select sales reporting period"
              className="anim-popover-in absolute right-0 z-30 mt-1.5 w-40 origin-top-right rounded-xl border border-[#E2E0EB] bg-white p-1 shadow-[0_10px_28px_rgba(20,18,26,0.12)]"
            >
              {RANGE_OPTIONS.map((opt) => {
                const selected = opt.value === range;
                return (
                  <li key={opt.value} role="option" aria-selected={selected}>
                    <button
                      type="button"
                      onClick={() => handleRangeChange(opt.value)}
                      className={`flex w-full cursor-pointer items-center justify-between rounded-lg px-2.5 py-2 text-left text-[13px] transition-colors ${
                        selected
                          ? "bg-[#EDE5F6] font-semibold text-[#4E2A84]"
                          : "font-medium text-[#14121A] hover:bg-[#F5F3FA]"
                      }`}
                    >
                      <span>{opt.label}</span>
                      {selected ? (
                        <Check className="h-3.5 w-3.5 text-[#4E2A84]" aria-hidden="true" />
                      ) : null}
                    </button>
                  </li>
                );
              })}
            </ul>
          ) : null}
        </div>
      </div>

      {/* Chart Canvas or Empty State */}
      <div className="relative mt-4">
        {!hasSales || points.length === 0 ? (
          <div className="flex h-[210px] flex-col items-center justify-center rounded-2xl border border-dashed border-[#E2E0EB] bg-[#FAF9FC] px-4 text-center">
            <p className="text-[14px] font-semibold text-[#14121A]">
              {unavailable ? "Sales data is temporarily unavailable." : `No verified sales in ${activeRangeLabel.toLowerCase()}`}
            </p>
            <p className="mt-1 max-w-sm text-[12.5px] text-[#6B6779]">
              {unavailable ? "Refresh to try again." : "Verified campus orders (net of successful refunds, MYT) will appear here automatically."}
            </p>
          </div>
        ) : (
          <div className="relative w-full">
            <svg
              viewBox={`0 0 ${width} ${height}`}
              role="img"
              aria-label={`Net sales in RM over ${activeRangeLabel} (MYT)`}
              className={`h-auto w-full overflow-visible transition-opacity duration-150 ${
                isPending ? "opacity-60" : "opacity-100"
              }`}
              onMouseLeave={() => setHoveredIdx(null)}
            >
              <defs>
                <linearGradient id={gradientId} x1="0" y1="0" x2="0" y2="1">
                  <stop offset="0%" stopColor="#4E2A84" stopOpacity="0.14" />
                  <stop offset="100%" stopColor="#4E2A84" stopOpacity="0.01" />
                </linearGradient>
              </defs>

              {/* Horizontal Gridlines + Y-axis labels */}
              {yTicks.map((tick) => {
                const y = padTop + plotH - (tick / yMax) * plotH;
                return (
                  <g key={tick}>
                    <line
                      x1={padLeft}
                      y1={y}
                      x2={width - padRight}
                      y2={y}
                      stroke="#F0EEF3"
                      strokeWidth="1"
                    />
                    <text
                      x={padLeft - 10}
                      y={y + 4}
                      textAnchor="end"
                      fontSize="11"
                      fill="#7A7589"
                    >
                      {Math.round(tick)}
                    </text>
                  </g>
                );
              })}

              {/* Subtle Area Fill under straight segments */}
              {areaPath ? <path d={areaPath} fill={`url(#${gradientId})`} /> : null}

              {/* Straight-segment Purple Line (no artificial smoothing) */}
              {linePath ? (
                <path
                  d={linePath}
                  fill="none"
                  stroke="#4E2A84"
                  strokeWidth="2.2"
                  strokeLinejoin="round"
                  strokeLinecap="round"
                />
              ) : null}

              {/* Data Points + X-axis Labels */}
              {coords.map((c, idx) => {
                const isHovered = hoveredIdx === idx;
                const showLabel =
                  idx === 0 ||
                  idx === coords.length - 1 ||
                  idx % labelStep === 0;
                return (
                  <g key={c.pt.day}>
                    {isHovered ? (
                      <line
                        x1={c.x}
                        y1={padTop}
                        x2={c.x}
                        y2={padTop + plotH}
                        stroke="#4E2A84"
                        strokeOpacity="0.22"
                        strokeDasharray="3 3"
                      />
                    ) : null}

                    <circle
                      cx={c.x}
                      cy={c.y}
                      r={isHovered ? 5.5 : points.length > 14 ? 3 : 4.2}
                      fill="#FFFFFF"
                      stroke="#4E2A84"
                      strokeWidth={isHovered ? 2.6 : 2}
                    />

                    {/* Invisible larger hit target for smooth hover & keyboard focus */}
                    <circle
                      cx={c.x}
                      cy={c.y}
                      r={14}
                      fill="transparent"
                      className="cursor-pointer"
                      onMouseEnter={() => setHoveredIdx(idx)}
                      onFocus={() => setHoveredIdx(idx)}
                      onBlur={() => setHoveredIdx(null)}
                      tabIndex={0}
                      aria-label={`${c.pt.periodLabel}: RM ${c.rm.toFixed(2)} (${c.pt.orders} verified paid orders)`}
                    />

                    {showLabel ? (
                      <text
                        x={c.x}
                        y={height - 8}
                        textAnchor="middle"
                        fontSize="11"
                        fill={isHovered ? "#4E2A84" : "#7A7589"}
                        fontWeight={isHovered ? "600" : "400"}
                      >
                        {c.pt.label}
                      </text>
                    ) : null}
                  </g>
                );
              })}
            </svg>

            {/* Interactive Tooltip */}
            {activePoint ? (
              <div
                role="status"
                className="pointer-events-none absolute top-1 right-2 rounded-xl border border-[#E2E0EB] bg-white/95 px-3 py-2 text-[12px] shadow-[0_6px_18px_rgba(20,18,26,0.1)] backdrop-blur-sm"
              >
                <p className="font-medium text-[#6B6779]">
                  {activePoint.pt.periodLabel} (MYT)
                </p>
                <p className="tabular-price mt-0.5 text-[14px] font-bold text-[#14121A]">
                  RM {activePoint.rm.toFixed(2)}
                </p>
                <p className="tabular-price text-[11px] text-[#6B6779]">
                  {activePoint.pt.orders}{" "}
                  {activePoint.pt.orders === 1 ? "verified paid order" : "verified paid orders"}
                </p>
              </div>
            ) : null}
          </div>
        )}
      </div>
    </section>
  );
}
