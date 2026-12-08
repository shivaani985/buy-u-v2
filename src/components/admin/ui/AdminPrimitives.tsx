import type { ReactNode } from "react";
import { AlertCircle, Inbox } from "lucide-react";

/**
 * Shared administrative UI foundation for Phase AC01 and subsequent
 * Admin Console module redesigns.
 */

export function AdminPageHeader({
  title,
  subtitle,
  actions,
}: {
  title: string;
  subtitle?: string;
  actions?: ReactNode;
}) {
  return (
    <div className="flex flex-wrap items-start justify-between gap-4">
      <div className="min-w-0">
        <h1 className="text-[28px] font-semibold leading-tight tracking-[-0.025em] text-[#14121A] sm:text-[31px]">
          {title}
        </h1>
        {subtitle ? (
          <p className="mt-1 text-[13.5px] text-[#4A4656]">{subtitle}</p>
        ) : null}
      </div>
      {actions ? (
        <div className="flex flex-wrap items-center gap-2.5">{actions}</div>
      ) : null}
    </div>
  );
}

export type AdminMetricTone = "purple" | "teal" | "blue" | "amber";

const METRIC_ICON_STYLES: Record<AdminMetricTone, string> = {
  purple: "bg-[#EDE5F6] text-[#4E2A84]",
  teal: "bg-[#DDF5F2] text-[#008285]",
  blue: "bg-[#E4F0FC] text-[#1D70B8]",
  amber: "bg-[#FEF3E6] text-[#B54708]",
};

export function AdminMetricCard({
  label,
  value,
  meta,
  icon,
  tone = "purple",
  wrapMeta = false,
}: {
  label: string;
  value: string;
  meta?: string;
  icon?: ReactNode;
  tone?: AdminMetricTone;
  wrapMeta?: boolean;
}) {
  return (
    <div className="flex items-start gap-3.5 rounded-[18px] border border-[#E2E0EB] bg-white p-4 shadow-[0_1px_3px_rgba(20,18,26,0.03)] transition-colors duration-150 hover:border-[#CFCBE0]">
      {icon ? (
        <div
          className={`flex h-11 w-11 shrink-0 items-center justify-center rounded-2xl ${METRIC_ICON_STYLES[tone]}`}
          aria-hidden="true"
        >
          {icon}
        </div>
      ) : null}
      <div className="min-w-0 flex-1">
        <p className="truncate text-[12.5px] font-medium text-[#4A4656]">{label}</p>
        <p className="tabular-nums mt-1 text-[24px] font-bold leading-tight tracking-[-0.02em] text-[#14121A]">
          {value}
        </p>
        {meta ? (
          <p className={`mt-1 text-[11.5px] text-[#6B6779] ${wrapMeta ? "leading-snug" : "truncate"}`}>
            {meta}
          </p>
        ) : null}
      </div>
    </div>
  );
}

export type AdminBadgeTone =
  | "success"
  | "warning"
  | "danger"
  | "info"
  | "purple"
  | "neutral";

const BADGE_STYLES: Record<AdminBadgeTone, { wrap: string; dot: string }> = {
  success: { wrap: "bg-[#ECFDF3] text-[#027A48]", dot: "bg-[#027A48]" },
  warning: { wrap: "bg-[#FEF3E6] text-[#B54708]", dot: "bg-[#B54708]" },
  danger: { wrap: "bg-[#FEF2F2] text-[#B42318]", dot: "bg-[#B42318]" },
  info: { wrap: "bg-[#E4F0FC] text-[#1D70B8]", dot: "bg-[#1D70B8]" },
  purple: { wrap: "bg-[#EDE5F6] text-[#4E2A84]", dot: "bg-[#4E2A84]" },
  neutral: { wrap: "bg-[#F0EEF3] text-[#4A4656]", dot: "bg-[#6B6779]" },
};

export function resolveAdminStatusTone(status: string): AdminBadgeTone {
  const s = status.toLowerCase().trim();
  if (["published", "active", "paid", "completed", "succeeded", "resolved", "pass"].includes(s)) {
    return "success";
  }
  if (["open", "submitted", "processing", "pending", "pending_execution", "awaiting_execution"].includes(s)) {
    return "warning";
  }
  if (["hidden", "suspended", "failed", "disputed", "reconciliation_required", "late_payment_review", "flag"].includes(s)) {
    return "danger";
  }
  if (["under_review"].includes(s)) return "info";
  if (["refunded", "business", "student_business"].includes(s)) return "purple";
  return "neutral";
}

export function formatAdminStatusLabel(status: string): string {
  const map: Record<string, string> = {
    published: "Published",
    hidden: "Hidden",
    draft: "Draft",
    archived: "Archived",
    active: "Active",
    suspended: "Suspended",
    closed: "Closed",
    open: "Open",
    submitted: "Submitted",
    under_review: "Under Review",
    resolved: "Resolved",
    dismissed: "Dismissed",
    paid: "Paid",
    completed: "Completed",
    pending_execution: "Pending Execution",
    processing: "Processing",
    succeeded: "Succeeded",
    failed: "Failed",
    reconciliation_required: "Reconciliation Required",
    late_payment_review: "Late Payment Review",
    business: "Student Business",
    pre_loved: "Pre-loved",
    service: "Services",
  };
  const key = status.toLowerCase().trim();
  return map[key] ?? status.replace(/_/g, " ").replace(/\b\w/g, (c) => c.toUpperCase());
}

export function AdminStatusBadge({
  status,
  label,
  tone,
  showDot = true,
}: {
  status: string;
  label?: string;
  tone?: AdminBadgeTone;
  showDot?: boolean;
}) {
  const resolvedTone = tone ?? resolveAdminStatusTone(status);
  const style = BADGE_STYLES[resolvedTone];
  return (
    <span
      className={`inline-flex items-center gap-1.5 whitespace-nowrap rounded-full px-2.5 py-0.5 text-[11.5px] font-semibold ${style.wrap}`}
    >
      {showDot ? (
        <span className={`h-1.5 w-1.5 shrink-0 rounded-full ${style.dot}`} aria-hidden="true" />
      ) : null}
      <span>{label ?? formatAdminStatusLabel(status)}</span>
    </span>
  );
}

export function AdminCard({
  title,
  subtitle,
  headerAction,
  headerIcon,
  children,
  className = "",
}: {
  title?: string;
  subtitle?: string;
  headerAction?: ReactNode;
  headerIcon?: ReactNode;
  children: ReactNode;
  className?: string;
}) {
  return (
    <section
      className={`min-w-0 rounded-[18px] border border-[#E2E0EB] bg-white p-5 shadow-[0_1px_3px_rgba(20,18,26,0.03)] ${className}`}
    >
      {title || headerAction ? (
        <div className="mb-4 flex flex-wrap items-start justify-between gap-2">
          <div className="flex items-start gap-2.5">
            {headerIcon ? <div className="mt-0.5 shrink-0">{headerIcon}</div> : null}
            <div>
              {title ? (
                <h2 className="text-[16px] font-semibold leading-snug text-[#14121A]">
                  {title}
                </h2>
              ) : null}
              {subtitle ? (
                <p className="mt-0.5 text-[12px] text-[#6B6779]">{subtitle}</p>
              ) : null}
            </div>
          </div>
          {headerAction ? <div className="shrink-0">{headerAction}</div> : null}
        </div>
      ) : null}
      {children}
    </section>
  );
}

export function AdminEmptyState({
  title,
  description,
}: {
  title: string;
  description?: string;
}) {
  return (
    <div className="flex flex-col items-center justify-center rounded-2xl border border-dashed border-[#DFDCE8] bg-[#FAF9FC] px-4 py-8 text-center">
      <Inbox className="h-6 w-6 text-[#8B869B]" aria-hidden="true" />
      <p className="mt-2 text-[13px] font-semibold text-[#14121A]">{title}</p>
      {description ? (
        <p className="mt-0.5 max-w-sm text-[12px] text-[#6B6779]">{description}</p>
      ) : null}
    </div>
  );
}

export function AdminUnavailableState({
  message,
}: {
  message: string;
}) {
  return (
    <div
      role="alert"
      className="flex items-center gap-2.5 rounded-2xl border border-[#F9C6C2] bg-[#FEF2F2] px-4 py-3.5 text-[13px] font-semibold text-[#B42318]"
    >
      <AlertCircle className="h-4.5 w-4.5 shrink-0" aria-hidden="true" />
      <span>{message}</span>
    </div>
  );
}

export function AdminLoadingSkeleton() {
  return (
    <div className="animate-pulse space-y-6" aria-busy="true" aria-label="Loading admin workspace">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div className="space-y-2">
          <div className="h-8 w-44 rounded-lg bg-[#E6E3EE]" />
          <div className="h-4 w-64 rounded bg-[#ECEAF3]" />
        </div>
        <div className="flex gap-2">
          <div className="h-9 w-32 rounded-xl bg-[#E6E3EE]" />
          <div className="h-9 w-36 rounded-xl bg-[#E6E3EE]" />
        </div>
      </div>
      <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
        {[1, 2, 3, 4].map((i) => (
          <div key={i} className="h-24 rounded-[18px] border border-[#E2E0EB] bg-white p-4">
            <div className="h-4 w-28 rounded bg-[#ECEAF3]" />
            <div className="mt-3 h-7 w-20 rounded bg-[#E6E3EE]" />
          </div>
        ))}
      </div>
      <div className="grid gap-4 lg:grid-cols-12">
        <div className="h-64 rounded-[18px] border border-[#E2E0EB] bg-white lg:col-span-7" />
        <div className="h-64 rounded-[18px] border border-[#E2E0EB] bg-white lg:col-span-5" />
      </div>
    </div>
  );
}
