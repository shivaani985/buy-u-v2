import { Layers } from "lucide-react";

interface EarningsBreakdownProps {
  unavailable?: boolean;
  pendingSettlementSen: number;
  protectionReserveSen: number;
  frozenEarningsSen: number;
  availableBalanceSen: number;
  currentEarningsTotalSen: number;
  reservedWithdrawalsSen?: number;
  totalPaidOutSen?: number;
}

function formatRm(sen: number): string {
  return `RM ${(Math.max(0, sen) / 100).toFixed(2)}`;
}

export function EarningsBreakdown({
  unavailable = false,
  pendingSettlementSen,
  protectionReserveSen,
  frozenEarningsSen,
  availableBalanceSen,
  currentEarningsTotalSen,
  reservedWithdrawalsSen = 0,
  totalPaidOutSen = 0,
}: EarningsBreakdownProps) {
  if (unavailable) {
    return (
      <section
        aria-labelledby="earnings-breakdown-heading"
        className="rounded-[18px] border border-[#ECEAF2] bg-white p-5 shadow-[0_2px_8px_rgba(20,18,26,0.04)]"
      >
        <div className="flex items-center gap-2">
          <Layers
            className="h-[18px] w-[18px] text-[#4E2A84]"
            strokeWidth={1.9}
            aria-hidden="true"
          />
          <h2
            id="earnings-breakdown-heading"
            className="text-[16px] font-semibold tracking-[-0.01em] text-[#14121A]"
          >
            Earnings breakdown
          </h2>
        </div>
        <p className="mt-3 text-xs text-[#6B6779]">
          Verified earnings balances are temporarily unavailable. Refresh to try again.
        </p>
      </section>
    );
  }
  const categories = [
    {
      key: "pending",
      label: "Pending Settlement",
      amountSen: pendingSettlementSen,
      color: "#4E2A84",
    },
    {
      key: "reserve",
      label: "Protection Reserve",
      amountSen: protectionReserveSen,
      color: "#00A3A6",
    },
    {
      key: "frozen",
      label: "Frozen Earnings",
      amountSen: frozenEarningsSen,
      color: "#1D70B8",
    },
    {
      key: "available",
      label: "Available Balance",
      amountSen: availableBalanceSen,
      color: "#C4B5E3",
    },
  ];

  const radius = 46;
  const strokeWidth = 13;
  const circumference = 2 * Math.PI * radius;
  const total = Math.max(0, currentEarningsTotalSen);

  let cumulativeFraction = 0;
  const segments = categories
    .filter((cat) => cat.amountSen > 0 && total > 0)
    .map((cat) => {
      const fraction = cat.amountSen / total;
      const dashLength = fraction * circumference;
      const offset = -cumulativeFraction * circumference;
      cumulativeFraction += fraction;
      return { ...cat, dashLength, offset };
    });

  return (
    <section
      aria-labelledby="earnings-breakdown-heading"
      className="rounded-[18px] border border-[#ECEAF2] bg-white p-5 shadow-[0_2px_8px_rgba(20,18,26,0.04)]"
    >
      <div className="flex items-center gap-2">
        <Layers
          className="h-[18px] w-[18px] text-[#4E2A84]"
          strokeWidth={1.9}
          aria-hidden="true"
        />
        <h2
          id="earnings-breakdown-heading"
          className="text-[16px] font-semibold tracking-[-0.01em] text-[#14121A]"
        >
          Earnings breakdown
        </h2>
      </div>

      <div className="mt-4 flex flex-col items-center gap-4 2xl:flex-row 2xl:items-center">
        {/* Donut Chart */}
        <div className="relative h-[120px] w-[120px] shrink-0">
          <svg
            viewBox="0 0 120 120"
            role="img"
            aria-label={`Current earnings total ${formatRm(total)}`}
            className="h-full w-full -rotate-90"
          >
            <circle
              cx="60"
              cy="60"
              r={radius}
              fill="none"
              stroke="#F0EEF3"
              strokeWidth={strokeWidth}
            />
            {segments.map((seg) => (
              <circle
                key={seg.key}
                cx="60"
                cy="60"
                r={radius}
                fill="none"
                stroke={seg.color}
                strokeWidth={strokeWidth}
                strokeDasharray={`${seg.dashLength} ${circumference}`}
                strokeDashoffset={seg.offset}
              />
            ))}
          </svg>
          <div className="pointer-events-none absolute inset-0 flex flex-col items-center justify-center px-4 text-center">
            <span className="text-[10px] font-semibold text-[#6B6779]">RM</span>
            <span className="tabular-price text-[15px] font-bold leading-tight text-[#14121A]">
              {(total / 100).toFixed(2)}
            </span>
            <span className="mt-0.5 text-[9.5px] font-medium leading-none text-[#7A7589]">
              Balance
            </span>
          </div>
        </div>

        {/* 4-Category Reconciled Legend */}
        <ul className="w-full min-w-0 flex-1 space-y-2.5">
          {categories.map((cat) => (
            <li
              key={cat.key}
              className="flex items-center justify-between gap-2 text-[12.5px]"
            >
              <span className="flex min-w-0 items-center gap-2 text-[#4A4656]">
                <span
                  className="h-2.5 w-2.5 shrink-0 rounded-full"
                  style={{ backgroundColor: cat.color }}
                  aria-hidden="true"
                />
                <span className="whitespace-nowrap">{cat.label}</span>
              </span>
              <span className="tabular-price shrink-0 font-semibold text-[#14121A]">
                {formatRm(cat.amountSen)}
              </span>
            </li>
          ))}
        </ul>
      </div>

      {reservedWithdrawalsSen > 0 || totalPaidOutSen > 0 ? (
        <p className="mt-3.5 border-t border-[#F0EEF3] pt-2.5 text-[11.5px] text-[#6B6779]">
          {reservedWithdrawalsSen > 0
            ? `Processing withdrawals: ${formatRm(reservedWithdrawalsSen)}`
            : null}
          {reservedWithdrawalsSen > 0 && totalPaidOutSen > 0 ? " · " : null}
          {totalPaidOutSen > 0
            ? `Previously paid out: ${formatRm(totalPaidOutSen)}`
            : null}
        </p>
      ) : null}
    </section>
  );
}
