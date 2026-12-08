import { SkeletonRegion } from "@/components/loading/Skeleton";

export default function AccountLoading() {
  return (
    <SkeletonRegion label="account settings" className="min-h-[calc(100vh-4rem)] bg-[#F7F7F9]">
      <div className="mx-auto w-full max-w-[1060px] motion-safe:animate-pulse px-4 py-8 sm:px-6 lg:px-10">
        <div className="mb-6 space-y-2">
          <div className="h-3 w-24 rounded bg-[#E6E3EE]" />
          <div className="h-8 w-44 rounded-lg bg-[#E6E3EE]" />
        </div>
        <div className="grid grid-cols-1 gap-6 lg:grid-cols-[260px_minmax(0,1fr)]">
          <div className="space-y-2 rounded-[20px] border border-[#E2E0EB] bg-white p-3">
            {Array.from({ length: 5 }).map((_, i) => (
              <div key={i} className="h-10 rounded-xl bg-[#F0EEF3]" />
            ))}
          </div>
          <div className="space-y-5 rounded-[20px] border border-[#E2E0EB] bg-white p-7">
            <div className="h-6 w-48 rounded bg-[#E6E3EE]" />
            <div className="grid grid-cols-1 gap-6 md:grid-cols-[200px_1fr]">
              <div className="h-48 rounded-2xl bg-[#F0EEF3]" />
              <div className="space-y-4">
                <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                  <div className="h-11 rounded-xl bg-[#F0EEF3]" />
                  <div className="h-11 rounded-xl bg-[#F0EEF3]" />
                </div>
                <div className="h-24 rounded-xl bg-[#F0EEF3]" />
                <div className="h-11 w-60 rounded-xl bg-[#F0EEF3]" />
              </div>
            </div>
          </div>
        </div>
      </div>
    </SkeletonRegion>
  );
}
