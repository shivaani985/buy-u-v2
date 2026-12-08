import { SkeletonRegion } from "@/components/loading/Skeleton";

export default function Loading() {
  return (
    <SkeletonRegion label="storefront editor" className="grid grid-cols-1 gap-5 motion-safe:animate-pulse xl:grid-cols-12">
      <div className="space-y-4 xl:col-span-7">
        <div className="h-[340px] rounded-[20px] border border-[#ECEAF2] bg-white p-6" />
        <div className="h-[220px] rounded-[20px] border border-[#ECEAF2] bg-white p-6" />
        <div className="h-[140px] rounded-[20px] border border-[#ECEAF2] bg-white p-6" />
      </div>
      <div className="xl:col-span-5">
        <div className="h-[520px] rounded-[20px] border border-[#ECEAF2] bg-white p-5" />
      </div>
    </SkeletonRegion>
  );
}
