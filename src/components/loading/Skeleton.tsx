import type { ReactNode } from "react";
import styles from "./skeleton.module.css";

export const skeletonPanel = "min-w-0 rounded-[18px] border border-[var(--bu-border)] bg-white p-4 sm:p-5";

export function SkeletonRegion({ label, children, className }: {
  label: string;
  children: ReactNode;
  className?: string;
}) {
  return (
    <div data-skeleton={label}>
      <span role="status" className="sr-only">Loading {label}…</span>
      <div role="region" aria-label={label} aria-busy="true">
        <div aria-hidden="true" className={className}>{children}</div>
      </div>
    </div>
  );
}

export function Bone({ className = "", accent = false }: { className?: string; accent?: boolean }) {
  return <div aria-hidden="true" className={`${styles.bone} ${accent ? styles.accent : ""} ${className.includes("rounded-") ? "" : "rounded-md"} ${className}`} />;
}

export function Heading({ actions = false }: { actions?: boolean }) {
  return (
    <div className="flex flex-wrap items-center justify-between gap-3">
      <div className="w-full max-w-xs space-y-2">
        <Bone className="h-8 w-48 max-w-full" />
        <Bone className="h-4 w-full" />
      </div>
      {actions && <Bone className="h-10 w-32 rounded-xl" />}
    </div>
  );
}

export function Chips({ count = 4 }: { count?: number }) {
  return (
    <div className="flex gap-2 overflow-hidden">
      {Array.from({ length: count }, (_, index) => <Bone key={index} className="h-9 min-w-16 flex-1 rounded-full" />)}
    </div>
  );
}

export function ListingCards({ className, count = 6, imageClass = "aspect-[1/0.94]" }: {
  className: string;
  count?: number;
  imageClass?: string;
}) {
  return (
    <div className={className}>
      {Array.from({ length: count }, (_, index) => (
        <div key={index} className="min-w-0 rounded-[20px] border border-[var(--bu-border)] bg-white p-2.5">
          <Bone className={`w-full rounded-[15px] ${imageClass}`} />
          <div className="space-y-2 px-1 pt-2.5">
            <Bone className="h-4 w-4/5" />
            <Bone className="h-3 w-3/5" />
            <Bone className="h-3 w-2/5" />
            <div className="flex items-center justify-between gap-2">
              <Bone accent className="h-4 w-1/3" />
              <Bone className="size-8 shrink-0 rounded-full" />
            </div>
          </div>
        </div>
      ))}
    </div>
  );
}

export function Metrics({ count = 4, className = "grid gap-3 sm:grid-cols-2 xl:grid-cols-4" }: {
  count?: number;
  className?: string;
}) {
  return (
    <div className={className}>
      {Array.from({ length: count }, (_, index) => (
        <div key={index} className={`${skeletonPanel} space-y-2`}>
          <Bone accent className="size-9 rounded-xl" />
          <Bone className="h-3 w-4/5" />
          <Bone accent className="h-6 w-3/5" />
        </div>
      ))}
    </div>
  );
}

export function Chart({ ring = false }: { ring?: boolean }) {
  return (
    <div className={`${skeletonPanel} space-y-4`}>
      <Bone className="h-4 w-2/3" />
      {ring ? (
        <div className="grid h-44 place-items-center">
          <div className="size-32 rounded-full border-[24px] border-[var(--bu-muted)]" />
        </div>
      ) : <Bone className="h-44 rounded-xl" />}
    </div>
  );
}

export function Table({ columns = 5, rows = 5, filters = true, paging = true }: {
  columns?: number;
  rows?: number;
  filters?: boolean;
  paging?: boolean;
}) {
  return (
    <div className={`${skeletonPanel} space-y-3`}>
      {filters && (
        <div className="flex flex-wrap gap-2">
          <Bone className="h-10 w-full max-w-xs rounded-xl" />
          <Bone className="h-10 w-24 rounded-xl" />
        </div>
      )}
      <div className="divide-y divide-[var(--bu-border)]">
        {Array.from({ length: rows + 1 }, (_, row) => (
          <div key={row} className="flex items-center gap-3 py-3 sm:gap-5">
            {Array.from({ length: columns }, (_, column) => (
              <div key={column} className={column === 0 ? "min-w-0 flex-[2]" : column === columns - 1 ? "min-w-0 flex-1" : "hidden min-w-0 flex-1 sm:block"}>
                <Bone className={row === 0 ? "h-3 w-3/4" : column === columns - 1 ? "ml-auto h-5 w-3/4 rounded-full" : "h-4 w-5/6"} />
              </div>
            ))}
          </div>
        ))}
      </div>
      {paging && <Bone className="ml-auto h-8 w-28 rounded-xl" />}
    </div>
  );
}

export function Rows({ count = 3, thumbnails = true }: { count?: number; thumbnails?: boolean }) {
  return (
    <div className="divide-y divide-[var(--bu-border)]">
      {Array.from({ length: count }, (_, index) => (
        <div key={index} className="flex items-center gap-3 py-3">
          {thumbnails && <Bone accent className="size-12 shrink-0 rounded-xl" />}
          <div className="min-w-0 flex-1 space-y-2">
            <Bone className="h-4 w-4/5 max-w-72" />
            <Bone className="h-3 w-3/5 max-w-48" />
          </div>
          <Bone className="h-4 w-1/6 max-w-24" />
        </div>
      ))}
    </div>
  );
}

export function Fields({ count = 3 }: { count?: number }) {
  return (
    <div className="space-y-4">
      {Array.from({ length: count }, (_, index) => (
        <div key={index} className="space-y-2">
          <Bone className="h-3 w-24" />
          <Bone className="h-11 rounded-xl" />
        </div>
      ))}
    </div>
  );
}
