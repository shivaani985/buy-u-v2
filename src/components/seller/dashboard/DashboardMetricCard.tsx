import Link from "next/link";
import type { LucideIcon } from "lucide-react";

interface DashboardMetricCardProps {
  label: string;
  value: string;
  subtitle: string;
  icon: LucideIcon;
  variant?: "primary" | "default";
  subtitleTone?: "default" | "warning";
  href?: string;
}

export function DashboardMetricCard({
  label,
  value,
  subtitle,
  icon: Icon,
  variant = "default",
  subtitleTone = "default",
  href,
}: DashboardMetricCardProps) {
  const isPrimary = variant === "primary";

  const content = (
    <div
      className={`flex h-full flex-col justify-between rounded-[18px] p-4 transition-all duration-150 sm:p-5 ${
        isPrimary
          ? "bg-[#4E2A84] text-white shadow-[0_8px_24px_rgba(78,42,132,0.22)]"
          : "border border-[#ECEAF2] bg-white text-[#14121A] shadow-[0_2px_8px_rgba(20,18,26,0.04)]"
      } ${
        href
          ? isPrimary
            ? "hover:-translate-y-0.5 hover:bg-[#442375]"
            : "bu-card hover:border-[#4E2A84]/30"
          : ""
      }`}
    >
      <div
        className={`flex h-9 w-9 items-center justify-center rounded-xl ${
          isPrimary
            ? "bg-white/15 text-white"
            : "bg-[#F4F0FA] text-[#4E2A84]"
        }`}
      >
        <Icon className="h-[18px] w-[18px]" strokeWidth={1.9} aria-hidden="true" />
      </div>

      <div className="mt-3.5">
        <p
          className={`text-[13px] font-medium ${
            isPrimary ? "text-white/85" : "text-[#5B5668]"
          }`}
        >
          {label}
        </p>
        <p
          className={`tabular-price mt-1 whitespace-nowrap text-[24px] font-bold leading-[1.12] tracking-[-0.025em] 2xl:text-[27px] ${
            isPrimary ? "text-white" : "text-[#14121A]"
          }`}
        >
          {value}
        </p>
        <p
          className={`mt-1.5 text-[12px] font-medium ${
            isPrimary
              ? "text-white/75"
              : subtitleTone === "warning"
                ? "text-[#B54708]"
                : "text-[#6B6779]"
          }`}
        >
          {subtitle}
        </p>
      </div>
    </div>
  );

  if (href) {
    return (
      <Link
        href={href}
        className="block h-full rounded-[18px] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#4E2A84]"
      >
        {content}
      </Link>
    );
  }

  return content;
}
