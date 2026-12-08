import { SkeletonRegion } from "@/components/loading/Skeleton";

export default function SellerListingsLoading() {
  return (
    <SkeletonRegion label="seller listings" className="space-y-4">
      <div className="grid grid-cols-2 gap-3.5 lg:grid-cols-4">
        {[0, 1, 2, 3].map((i) => (
          <div
            key={i}
            className="h-[116px] motion-safe:animate-pulse rounded-[18px] border border-[#ECEAF2] bg-white p-5"
          />
        ))}
      </div>
      <div className="flex gap-2.5">
        {[0, 1, 2, 3, 4].map((i) => (
          <div
            key={i}
            className="h-10 w-32 motion-safe:animate-pulse rounded-xl bg-white border border-[#ECEAF2]"
          />
        ))}
      </div>
      <div className="h-[460px] motion-safe:animate-pulse rounded-[20px] border border-[#ECEAF2] bg-white" />
    </SkeletonRegion>
  );
}
