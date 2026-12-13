// LEGACY (UNUSED): Replaced by src/components/home/SearchHero.tsx — do not edit for live homepage changes
import Image from "next/image";
import Link from "next/link";
import {
  ArrowRight,
  Briefcase,
  Gift,
  Star,
  Store,
  Tag,
  Wrench,
} from "lucide-react";
import { ListingImage } from "@/components/shared/ListingImage";
import { formatFoodDate } from "@/lib/food";
import { formatSenToRm } from "@/lib/format";
import type { AuthSessionSummary, Listing } from "@/types/marketplace";

interface EditorialHeroProps {
  session: AuthSessionSummary;
  featuredListing?: Listing | null;
  useDemo?: boolean;
}

export function EditorialHero({
  session,
  featuredListing = null,
  useDemo = false,
}: EditorialHeroProps) {
  const role = (session.profile?.university_role ?? "").toLowerCase();
  const isStaff = session.isAuthenticated && role === "staff";
  const demoOnly = useDemo ? "?demo=1" : "";
  const demoParam = useDemo ? "&demo=1" : "";

  const secondaryCta = isStaff
    ? {
        href: `/marketplace?type=service${demoParam}`,
        label: "Explore Services",
        title: "Browse student services on campus",
        icon: "services" as const,
      }
    : {
        href: session.isAuthenticated ? "/sell" : "/login?next=%2Fsell",
        label: "List an Item",
        title: session.isAuthenticated
          ? "Create a campus listing or open your storefront"
          : "Sign in with your UMS student email to start selling",
        icon: "sell" as const,
      };

  const featuredHref = featuredListing
    ? featuredListing.isDemo
      ? `/listings/${encodeURIComponent(featuredListing.slug)}?demo=1`
      : `/listings/${encodeURIComponent(featuredListing.slug)}`
    : `/marketplace?type=business${demoParam}`;

  const isPreOrder = featuredListing?.foodSchedule?.mode === "pre_order";
  const cutoffLabel =
    isPreOrder && featuredListing?.foodSchedule?.cutoff
      ? formatFoodDate(featuredListing.foodSchedule.cutoff)
      : null;

  return (
    <section aria-labelledby="hero-heading" className="pt-1 pb-2">
      <div className="grid grid-cols-1 gap-4 lg:grid-cols-12 lg:items-stretch">
        {/* Left Main Bento Card (60%): Soft Lavender Campus Hero */}
        <div className="relative flex flex-col justify-between overflow-hidden rounded-[24px] border border-[#E4DCF2] bg-gradient-to-br from-[#F3EEFB] via-[#EDE5F6] to-[#E6DCF4] p-6 shadow-[0_2px_10px_rgba(20,18,26,0.04)] sm:p-8 lg:col-span-7 lg:p-9">
          {/* Blended Campus Illustration (Right-Bottom Decorative Layer) */}
          <div
            aria-hidden="true"
            className="pointer-events-none absolute right-0 bottom-0 hidden h-[210px] w-[300px] select-none opacity-85 sm:block lg:h-[240px] lg:w-[330px] xl:h-[260px] xl:w-[370px]"
            style={{
              maskImage:
                "linear-gradient(to right, transparent 0%, rgba(0,0,0,0.45) 22%, black 48%)",
              WebkitMaskImage:
                "linear-gradient(to right, transparent 0%, rgba(0,0,0,0.45) 22%, black 48%)",
            }}
          >
            <Image
              src="/images/design/campus-marketplace-art.png"
              alt=""
              fill
              priority
              sizes="(max-width: 1024px) 300px, 370px"
              className="object-contain object-right-bottom mix-blend-multiply"
            />
          </div>

          <div className="relative z-10 max-w-[460px]">
            <p className="text-[11px] font-semibold uppercase tracking-[0.12em] text-[#4E2A84]">
              BUY-U CAMPUS MARKETPLACE
            </p>

            <h1
              id="hero-heading"
              className="mt-2.5 text-[32px] font-bold leading-[1.08] tracking-[-0.03em] text-[#14121A] sm:text-[40px] lg:text-[44px]"
            >
              The Campus Marketplace for UMS
            </h1>

            <p className="mt-3 max-w-[38ch] text-[14.5px] leading-[1.55] text-[#4A4656] sm:text-[15.5px]">
              Buy, sell, and support student businesses, pre-loved finds, campus
              food, and peer services across UMS.
            </p>
          </div>

          <div className="relative z-10 mt-6 flex flex-wrap items-center gap-3 pt-2">
            <Link
              href={`/marketplace${demoOnly}`}
              className="group inline-flex items-center gap-2 rounded-full bg-[#4E2A84] px-5 py-2.5 text-[14px] font-semibold text-white shadow-[0_4px_12px_rgba(78,42,132,0.22)] transition-all hover:bg-[#381C63] active:scale-[0.98]"
            >
              <span>Explore Marketplace</span>
              <ArrowRight
                className="h-4 w-4 transition-transform group-hover:translate-x-0.5"
                aria-hidden="true"
              />
            </Link>

            <Link
              href={secondaryCta.href}
              title={secondaryCta.title}
              className="inline-flex items-center gap-2 rounded-full border border-[#DFD8EA] bg-white/95 px-5 py-2.5 text-[14px] font-semibold text-[#14121A] shadow-[0_1px_4px_rgba(20,18,26,0.04)] transition-all hover:border-[#4E2A84]/40 hover:bg-white active:scale-[0.98]"
            >
              {secondaryCta.icon === "services" ? (
                <Wrench className="h-4 w-4 text-[#4E2A84]" aria-hidden="true" />
              ) : (
                <Tag className="h-4 w-4 text-[#4E2A84]" aria-hidden="true" />
              )}
              <span>{secondaryCta.label}</span>
            </Link>
          </div>
        </div>

        {/* Right Bento Column (40%): Featured Student Business + 2 Quick-Access Hub Tiles */}
        <div className="flex flex-col gap-3.5 lg:col-span-5">
          {/* Top-Right Bento Card: Featured Student Business */}
          {featuredListing ? (
            <Link
              href={featuredHref}
              className="group flex flex-1 flex-col justify-between overflow-hidden rounded-[20px] border border-[#ECEAF2] bg-white p-3 shadow-[0_2px_8px_rgba(20,18,26,0.04)] transition-all hover:-translate-y-0.5 hover:shadow-[0_8px_24px_rgba(20,18,26,0.07)] active:scale-[0.99]"
            >
              <div className="relative h-[168px] w-full overflow-hidden rounded-[14px] bg-[#F3F1F7] sm:h-[180px]">
                <div className="h-full w-full transition-transform duration-300 ease-out group-hover:scale-[1.03]">
                  <ListingImage
                    src={featuredListing.imageUrl}
                    alt={featuredListing.imageAlt || featuredListing.title}
                    fallback={
                      <div className="flex h-full w-full items-center justify-center bg-[#F3F1F7] text-[#4E2A84]">
                        <Store className="h-8 w-8" strokeWidth={1.6} />
                      </div>
                    }
                  />
                </div>

                {/* Top-Left Badge */}
                <span className="absolute top-2.5 left-2.5 inline-flex items-center gap-1.5 rounded-full bg-white/95 px-2.5 py-1 text-[11.5px] font-semibold text-[#14121A] shadow-[0_2px_8px_rgba(20,18,26,0.12)] backdrop-blur-sm">
                  <Star
                    className="h-3.5 w-3.5 fill-[#4E2A84] text-[#4E2A84]"
                    aria-hidden="true"
                  />
                  <span>Featured Student Business</span>
                </span>

                {/* Bottom-Left Status Pill */}
                <span
                  className={`absolute bottom-2.5 left-2.5 inline-flex items-center gap-1.5 rounded-full px-2.5 py-1 text-[11px] font-semibold shadow-xs backdrop-blur-sm ${
                    isPreOrder
                      ? "bg-[#E4F0FC]/95 text-[#14538A]"
                      : "bg-[#DDF5F2]/95 text-[#006B6E]"
                  }`}
                >
                  <span
                    className="h-1.5 w-1.5 rounded-full"
                    style={{
                      backgroundColor: isPreOrder ? "#1D70B8" : "#00A3A6",
                    }}
                    aria-hidden="true"
                  />
                  <span>
                    {isPreOrder
                      ? cutoffLabel
                        ? `Pre-order · Closes ${cutoffLabel}`
                        : "Pre-order"
                      : featuredListing.rating && featuredListing.rating > 0
                        ? `★ ${featuredListing.rating.toFixed(1)} · In stock`
                        : "In stock"}
                  </span>
                </span>
              </div>

              <div className="mt-2.5 flex items-baseline justify-between gap-3 px-1">
                <div className="min-w-0">
                  <h2 className="truncate text-[15px] font-semibold text-[#14121A] group-hover:text-[#4E2A84]">
                    {featuredListing.title}
                  </h2>
                  <p className="truncate text-[12px] text-[#6B6779]">
                    by {featuredListing.sellerDisplayName}
                  </p>
                </div>
                <span className="tabular-price shrink-0 text-[16px] font-bold text-[#14121A]">
                  {formatSenToRm(featuredListing.priceSen)}
                </span>
              </div>
            </Link>
          ) : (
            <Link
              href={featuredHref}
              className="group flex flex-1 flex-col justify-between rounded-[20px] border border-[#ECEAF2] bg-white p-5 shadow-[0_2px_8px_rgba(20,18,26,0.04)] transition-all hover:-translate-y-0.5 hover:shadow-[0_8px_24px_rgba(20,18,26,0.07)]"
            >
              <div className="flex items-start justify-between gap-3">
                <span className="inline-flex items-center gap-1.5 rounded-full bg-[#EDE5F6] px-2.5 py-1 text-[11.5px] font-semibold text-[#4E2A84]">
                  <Star
                    className="h-3.5 w-3.5 fill-[#4E2A84]"
                    aria-hidden="true"
                  />
                  <span>Featured Student Business</span>
                </span>
                <span className="flex h-9 w-9 items-center justify-center rounded-xl bg-[#F6F4FA] text-[#4E2A84]">
                  <Store className="h-4 w-4" aria-hidden="true" />
                </span>
              </div>

              <div className="mt-4">
                <h2 className="text-[16px] font-semibold text-[#14121A] group-hover:text-[#4E2A84]">
                  Support UMS Student Makers
                </h2>
                <p className="mt-1 text-[13px] leading-relaxed text-[#5B5668]">
                  Discover homemade campus food, crafts, and verified student
                  ventures across UMS.
                </p>
                <span className="mt-3 inline-flex items-center gap-1.5 text-[13px] font-semibold text-[#4E2A84]">
                  <span>Browse Student Businesses</span>
                  <ArrowRight
                    className="h-3.5 w-3.5 transition-transform group-hover:translate-x-0.5"
                    aria-hidden="true"
                  />
                </span>
              </div>
            </Link>
          )}

          {/* Bottom-Right Split Bento Tiles: Free Dorm Hub + Campus Services */}
          <div className="grid grid-cols-2 gap-3.5">
            <Link
              href={`/free-items${demoOnly}`}
              className="group flex flex-col justify-between rounded-[20px] border border-[#CBECE7] bg-[#DDF5F2] p-4 shadow-[0_2px_8px_rgba(20,18,26,0.03)] transition-all hover:-translate-y-0.5 hover:bg-[#D2F0EC] hover:shadow-[0_6px_18px_rgba(0,131,134,0.08)] active:scale-[0.98]"
            >
              <div className="flex items-center justify-between">
                <span className="flex h-9 w-9 items-center justify-center rounded-xl bg-white/85 text-[#008386] shadow-xs">
                  <Gift className="h-[18px] w-[18px]" aria-hidden="true" />
                </span>
                <ArrowRight
                  className="h-4 w-4 text-[#008386]/70 transition-transform group-hover:translate-x-0.5 group-hover:text-[#008386]"
                  aria-hidden="true"
                />
              </div>
              <div className="mt-3">
                <h2 className="text-[14.5px] font-semibold leading-snug text-[#14121A]">
                  Free Dorm Hub
                </h2>
                <p className="mt-0.5 text-[12px] text-[#356364]">
                  Give &amp; take on campus
                </p>
              </div>
            </Link>

            <Link
              href={`/marketplace?type=service${demoParam}`}
              className="group flex flex-col justify-between rounded-[20px] border border-[#E0D4F0] bg-[#EDE5F6] p-4 shadow-[0_2px_8px_rgba(20,18,26,0.03)] transition-all hover:-translate-y-0.5 hover:bg-[#E4D9F2] hover:shadow-[0_6px_18px_rgba(78,42,132,0.08)] active:scale-[0.98]"
            >
              <div className="flex items-center justify-between">
                <span className="flex h-9 w-9 items-center justify-center rounded-xl bg-white/85 text-[#4E2A84] shadow-xs">
                  <Briefcase className="h-[18px] w-[18px]" aria-hidden="true" />
                </span>
                <ArrowRight
                  className="h-4 w-4 text-[#4E2A84]/70 transition-transform group-hover:translate-x-0.5 group-hover:text-[#4E2A84]"
                  aria-hidden="true"
                />
              </div>
              <div className="mt-3">
                <h2 className="text-[14.5px] font-semibold leading-snug text-[#14121A]">
                  Campus Services
                </h2>
                <p className="mt-0.5 text-[12px] text-[#4E3A6E]">
                  Tech, design &amp; tutoring
                </p>
              </div>
            </Link>
          </div>
        </div>
      </div>
    </section>
  );
}
