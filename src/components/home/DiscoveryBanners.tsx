import Image from "next/image";
import Link from "next/link";
import { ArrowRight, Briefcase, Gift } from "lucide-react";

interface DiscoveryBannersProps {
  useDemo?: boolean;
}

export function DiscoveryBanners({ useDemo = false }: DiscoveryBannersProps) {
  const servicesHref = useDemo
    ? "/marketplace?type=service&demo=1"
    : "/marketplace?type=service";
  const freeItemsHref = useDemo ? "/free-items?demo=1" : "/free-items";

  return (
    <section
      aria-label="Campus Services and Free Items discovery"
      className="py-5 sm:py-6"
    >
      <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
        {/* Campus Services Banner */}
        <Link
          href={servicesHref}
          className="bu-press group relative flex min-h-[168px] flex-col justify-center overflow-hidden rounded-[22px] border border-[#E4DCF2] bg-[#F2ECFA] px-5 py-6 shadow-[0_2px_10px_rgba(20,18,26,0.04)] transition-[transform,box-shadow,border-color] duration-200 ease-out hover:-translate-y-0.5 hover:border-[#4E2A84]/35 hover:shadow-[0_8px_24px_rgba(78,42,132,0.08)] sm:min-h-[178px] sm:px-7 lg:min-h-[188px]"
        >
          {/* Text-free 3D Lavender Services Illustration */}
          <div
            aria-hidden="true"
            className="pointer-events-none absolute inset-0 select-none"
          >
            <Image
              src="/images/home/campus-services.webp"
              alt=""
              fill
              sizes="(max-width: 768px) 100vw, 50vw"
              className="object-cover object-right transition-transform duration-300 ease-out group-hover:scale-[1.02]"
            />
            <div className="absolute inset-0 bg-gradient-to-r from-[#F2ECFA]/95 via-[#F2ECFA]/80 to-transparent sm:from-[#F2ECFA]/90 sm:via-[#F2ECFA]/50 sm:to-transparent" />
          </div>

          <div className="relative z-10 flex max-w-[66%] items-start gap-3.5 sm:max-w-[58%]">
            <span className="mt-0.5 flex h-10 w-10 shrink-0 items-center justify-center rounded-2xl bg-white/95 text-[#4E2A84] shadow-[0_2px_8px_rgba(78,42,132,0.10)] ring-1 ring-[#E4DCF2]">
              <Briefcase className="h-5 w-5" strokeWidth={1.85} aria-hidden="true" />
            </span>
            <div className="min-w-0">
              <h2 className="text-[19px] font-bold leading-tight tracking-[-0.02em] text-[#14121A] sm:text-[21px]">
                Campus Services
              </h2>
              <p className="mt-1.5 text-[13px] leading-[1.45] text-[#4A4656] sm:text-[14px]">
                Discover student talent, from design to tutoring.
              </p>
              <span className="mt-3.5 inline-flex items-center gap-1.5 text-[13.5px] font-semibold text-[#4E2A84] transition-colors group-hover:text-[#381C63]">
                <span>Explore Services</span>
                <ArrowRight
                  className="h-4 w-4 transition-transform duration-150 group-hover:translate-x-0.5"
                  aria-hidden="true"
                />
              </span>
            </div>
          </div>
        </Link>

        {/* Free Items Banner */}
        <Link
          href={freeItemsHref}
          className="bu-press group relative flex min-h-[168px] flex-col justify-center overflow-hidden rounded-[22px] border border-[#CBECE7] bg-[#E8F7F5] px-5 py-6 shadow-[0_2px_10px_rgba(20,18,26,0.04)] transition-[transform,box-shadow,border-color] duration-200 ease-out hover:-translate-y-0.5 hover:border-[#00A3A6]/45 hover:shadow-[0_8px_24px_rgba(0,131,134,0.09)] sm:min-h-[178px] sm:px-7 lg:min-h-[188px]"
        >
          {/* Text-free 3D Mint-Teal Free Items Illustration */}
          <div
            aria-hidden="true"
            className="pointer-events-none absolute inset-0 select-none"
          >
            <Image
              src="/images/home/free-items.webp"
              alt=""
              fill
              sizes="(max-width: 768px) 100vw, 50vw"
              className="object-cover object-right transition-transform duration-300 ease-out group-hover:scale-[1.02]"
            />
            <div className="absolute inset-0 bg-gradient-to-r from-[#E8F7F5]/95 via-[#E8F7F5]/80 to-transparent sm:from-[#E8F7F5]/90 sm:via-[#E8F7F5]/50 sm:to-transparent" />
          </div>

          <div className="relative z-10 flex max-w-[66%] items-start gap-3.5 sm:max-w-[58%]">
            <span className="mt-0.5 flex h-10 w-10 shrink-0 items-center justify-center rounded-2xl bg-white/95 text-[#008386] shadow-[0_2px_8px_rgba(0,131,134,0.10)] ring-1 ring-[#CBECE7]">
              <Gift className="h-5 w-5" strokeWidth={1.85} aria-hidden="true" />
            </span>
            <div className="min-w-0">
              <h2 className="text-[19px] font-bold leading-tight tracking-[-0.02em] text-[#14121A] sm:text-[21px]">
                Free Items
              </h2>
              <p className="mt-1.5 text-[13px] leading-[1.45] text-[#4A4656] sm:text-[14px]">
                Give, take and reuse within the UMS community.
              </p>
              <span className="mt-3.5 inline-flex items-center gap-1.5 text-[13.5px] font-semibold text-[#008386] transition-colors group-hover:text-[#006B6E]">
                <span>Explore Free Items</span>
                <ArrowRight
                  className="h-4 w-4 transition-transform duration-150 group-hover:translate-x-0.5"
                  aria-hidden="true"
                />
              </span>
            </div>
          </div>
        </Link>
      </div>
    </section>
  );
}
