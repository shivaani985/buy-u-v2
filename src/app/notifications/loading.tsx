import { SkeletonRegion } from "@/components/loading/Skeleton";

export default function NotificationsLoading() {
  return (
    <SkeletonRegion label="notifications" className="mx-auto w-full max-w-[960px] motion-safe:animate-pulse px-4 py-6 sm:px-6 lg:px-8">
      <div className="space-y-5">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="h-8 w-44 rounded-lg bg-[#E6E3EE]" />
          <div className="h-9 w-36 rounded-full bg-[#ECEAF3]" />
        </div>
        <div className="flex flex-wrap items-center gap-2">
          {Array.from({ length: 5 }).map((_, idx) => (
            <div key={idx} className="h-9 w-24 rounded-full bg-[#ECEAF3]" />
          ))}
        </div>
        <div className="overflow-hidden rounded-[20px] border border-[#E2E0EB] bg-white">
          <div className="border-b border-[#E2E0EB] bg-[#F7F7F9] px-5 py-2.5">
            <div className="h-3.5 w-16 rounded bg-[#E6E3EE]" />
          </div>
          {Array.from({ length: 4 }).map((_, idx) => (
            <div
              key={idx}
              className="flex items-start gap-3.5 border-b border-[#E2E0EB] px-5 py-4 last:border-b-0"
            >
              <div className="h-10 w-10 shrink-0 rounded-full bg-[#F0EEF3]" />
              <div className="min-w-0 flex-1 space-y-2">
                <div className="h-4 w-56 rounded bg-[#E6E3EE]" />
                <div className="h-3.5 w-full max-w-md rounded bg-[#F0EEF3]" />
                <div className="h-3 w-32 rounded bg-[#F0EEF3]" />
              </div>
              <div className="h-8 w-16 shrink-0 rounded-xl bg-[#F0EEF3]" />
            </div>
          ))}
        </div>
      </div>
    </SkeletonRegion>
  );
}
