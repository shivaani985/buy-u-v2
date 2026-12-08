import { SkeletonRegion } from "@/components/loading/Skeleton";

export default function Loading() {
  return (
    <SkeletonRegion label="seller disputes" className="space-y-4 motion-safe:animate-pulse">
      {/* 4 Status Summary Cards Skeleton */}
      <div className="grid grid-cols-2 gap-3.5 xl:grid-cols-4">
        {Array.from({ length: 4 }).map((_, i) => (
          <div
            key={i}
            className="h-[82px] rounded-[18px] border border-[#ECEAF2] bg-white p-4"
          >
            <div className="flex items-center gap-3.5">
              <div className="h-10 w-10 rounded-xl bg-[#F0EEF3]" />
              <div className="space-y-2">
                <div className="h-3 w-20 rounded bg-[#F0EEF3]" />
                <div className="h-6 w-10 rounded bg-[#ECEAF2]" />
              </div>
            </div>
          </div>
        ))}
      </div>

      {/* Split Panel Skeleton */}
      <div className="grid grid-cols-1 gap-4 lg:grid-cols-12">
        <div className="space-y-3 rounded-[18px] border border-[#ECEAF2] bg-white p-4 lg:col-span-5 xl:col-span-4">
          <div className="h-5 w-24 rounded bg-[#ECEAF2]" />
          <div className="h-9 w-full rounded-xl bg-[#F0EEF3]" />
          <div className="grid grid-cols-2 gap-2">
            <div className="h-9 rounded-xl bg-[#F0EEF3]" />
            <div className="h-9 rounded-xl bg-[#F0EEF3]" />
          </div>
          {Array.from({ length: 5 }).map((_, i) => (
            <div key={i} className="h-[78px] rounded-xl bg-[#FAF9FC]" />
          ))}
        </div>

        <div className="space-y-4 rounded-[18px] border border-[#ECEAF2] bg-white p-5 lg:col-span-7 xl:col-span-8">
          <div className="flex items-center justify-between gap-3">
            <div className="space-y-2">
              <div className="h-6 w-52 rounded bg-[#ECEAF2]" />
              <div className="h-3.5 w-64 rounded bg-[#F0EEF3]" />
            </div>
            <div className="h-9 w-36 rounded-xl bg-[#F0EEF3]" />
          </div>
          <div className="h-20 rounded-2xl bg-[#FAF9FC]" />
          <div className="flex gap-2">
            <div className="h-9 w-28 rounded-xl bg-[#ECEAF2]" />
            <div className="h-9 w-36 rounded-xl bg-[#F0EEF3]" />
            <div className="h-9 w-28 rounded-xl bg-[#F0EEF3]" />
          </div>
          <div className="grid grid-cols-1 gap-4 xl:grid-cols-2">
            <div className="h-56 rounded-2xl bg-[#FAF9FC]" />
            <div className="h-56 rounded-2xl bg-[#FAF9FC]" />
          </div>
          <div className="h-28 rounded-2xl bg-[#FAF9FC]" />
        </div>
      </div>
    </SkeletonRegion>
  );
}
