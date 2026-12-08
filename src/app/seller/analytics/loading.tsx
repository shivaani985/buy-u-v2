import { SkeletonRegion } from "@/components/loading/Skeleton";

export default function Loading() {
  return (
    <SkeletonRegion label="seller analytics" className="space-y-4 motion-safe:animate-pulse">
      {/* Reporting Controls Skeleton */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-wrap gap-2">
          {Array.from({ length: 6 }).map((_, i) => (
            <div
              key={i}
              className="h-9 w-24 rounded-xl bg-[#ECEAF2]"
            />
          ))}
        </div>
        <div className="h-9 w-28 rounded-xl bg-[#ECEAF2]" />
      </div>

      {/* 4 KPI Cards Skeleton */}
      <div className="grid grid-cols-1 gap-3.5 sm:grid-cols-2 xl:grid-cols-4">
        {Array.from({ length: 4 }).map((_, i) => (
          <div
            key={i}
            className="h-[112px] rounded-[18px] border border-[#ECEAF2] bg-white p-5"
          >
            <div className="flex items-start gap-3.5">
              <div className="h-11 w-11 rounded-xl bg-[#F0EEF3]" />
              <div className="flex-1 space-y-2">
                <div className="h-3.5 w-24 rounded bg-[#F0EEF3]" />
                <div className="h-7 w-28 rounded bg-[#ECEAF2]" />
                <div className="h-3 w-32 rounded bg-[#F0EEF3]" />
              </div>
            </div>
          </div>
        ))}
      </div>

      {/* Chart + Revenue Breakdown Skeleton */}
      <div className="grid grid-cols-1 gap-4 xl:grid-cols-12">
        <div className="h-[340px] rounded-[18px] border border-[#ECEAF2] bg-white p-5 xl:col-span-8" />
        <div className="h-[340px] rounded-[18px] border border-[#ECEAF2] bg-white p-5 xl:col-span-4" />
      </div>

      {/* 3 Supporting Cards Skeleton */}
      <div className="grid grid-cols-1 gap-4 md:grid-cols-2 xl:grid-cols-12">
        <div className="h-[190px] rounded-[18px] border border-[#ECEAF2] bg-white p-5 xl:col-span-3" />
        <div className="h-[190px] rounded-[18px] border border-[#ECEAF2] bg-white p-5 xl:col-span-4" />
        <div className="h-[190px] rounded-[18px] border border-[#ECEAF2] bg-white p-5 xl:col-span-5" />
      </div>

      {/* Listing Performance Table Skeleton */}
      <div className="h-[320px] rounded-[18px] border border-[#ECEAF2] bg-white p-5" />
    </SkeletonRegion>
  );
}
