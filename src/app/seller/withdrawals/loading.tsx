import { SkeletonRegion } from "@/components/loading/Skeleton";

export default function Loading() {
  return (
    <SkeletonRegion label="earnings and withdrawals" className="space-y-4 motion-safe:animate-pulse">
      {/* Hero + Bank Readiness Skeleton */}
      <div className="grid grid-cols-1 gap-4 xl:grid-cols-12">
        <div className="h-[220px] rounded-[20px] bg-[#ECEAF2] xl:col-span-8" />
        <div className="h-[220px] rounded-[20px] border border-[#ECEAF2] bg-white p-5 xl:col-span-4" />
      </div>

      {/* Earnings Overview Skeleton */}
      <div className="space-y-3 rounded-[18px] border border-[#ECEAF2] bg-white p-5">
        <div className="h-5 w-40 rounded bg-[#ECEAF2]" />
        <div className="grid grid-cols-1 gap-3.5 sm:grid-cols-3">
          {Array.from({ length: 3 }).map((_, i) => (
            <div key={i} className="h-[116px] rounded-2xl bg-[#FAF9FC]" />
          ))}
        </div>
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 xl:grid-cols-4">
          {Array.from({ length: 4 }).map((_, i) => (
            <div key={i} className="h-[88px] rounded-2xl bg-[#FAF9FC]" />
          ))}
        </div>
      </div>

      {/* Earnings Breakdown Skeleton */}
      <div className="h-[200px] rounded-[18px] border border-[#ECEAF2] bg-white p-5" />

      {/* Withdrawal History Skeleton */}
      <div className="h-[240px] rounded-[18px] border border-[#ECEAF2] bg-white p-5" />
    </SkeletonRegion>
  );
}
