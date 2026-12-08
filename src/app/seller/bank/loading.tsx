import { SkeletonRegion } from "@/components/loading/Skeleton";

export default function Loading() {
  return (
    <SkeletonRegion label="payout bank account" className="grid grid-cols-1 gap-4 motion-safe:animate-pulse lg:grid-cols-12">
      <div className="space-y-4 lg:col-span-7">
        <div className="h-[320px] rounded-[20px] border border-[#ECEAF2] bg-white p-6" />
        <div className="h-[140px] rounded-[20px] border border-[#ECEAF2] bg-white p-5" />
      </div>
      <div className="space-y-4 lg:col-span-5">
        <div className="h-[240px] rounded-[20px] border border-[#ECEAF2] bg-white p-5" />
        <div className="h-[120px] rounded-[20px] border border-[#ECEAF2] bg-white p-5" />
      </div>
    </SkeletonRegion>
  );
}
