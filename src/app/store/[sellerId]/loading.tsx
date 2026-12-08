import { SkeletonRegion } from "@/components/loading/Skeleton";

export default function Loading() {
  return (
    <SkeletonRegion label="storefront" className="mx-auto w-full max-w-[1360px] space-y-5 px-4 py-6 motion-safe:animate-pulse sm:px-6 lg:px-8">
      <div className="h-[280px] rounded-[20px] border border-[#ECEAF2] bg-white" />
      <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
        {Array.from({ length: 4 }).map((_, i) => (
          <div
            key={i}
            className="h-16 rounded-[16px] border border-[#ECEAF2] bg-white"
          />
        ))}
      </div>
      <div className="grid grid-cols-1 gap-5 lg:grid-cols-12">
        <div className="h-[360px] rounded-[20px] border border-[#ECEAF2] bg-white lg:col-span-8" />
        <div className="space-y-4 lg:col-span-4">
          <div className="h-40 rounded-[20px] border border-[#ECEAF2] bg-white" />
          <div className="h-48 rounded-[20px] border border-[#ECEAF2] bg-white" />
        </div>
      </div>
    </SkeletonRegion>
  );
}
