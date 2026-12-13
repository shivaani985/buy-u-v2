"use client";

import { useState } from "react";
import Image from "next/image";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { ArrowRight, Search, X } from "lucide-react";
import type { AuthSessionSummary } from "@/types/marketplace";

interface SearchHeroProps {
  session: AuthSessionSummary;
  useDemo?: boolean;
}

// UI: HOME HERO IMAGE — Signed-in homepage hero banner (/images/home/hero-campus-v4.webp) and search bar
export function SearchHero({ session, useDemo = false }: SearchHeroProps) {
  const router = useRouter();
  const [query, setQuery] = useState("");

  const role = (session.profile?.university_role ?? "").toLowerCase();
  const isStaff = session.isAuthenticated && role === "staff";
  const demoOnly = useDemo ? "?demo=1" : "";
  const demoParam = useDemo ? "&demo=1" : "";

  const secondaryAction = isStaff
    ? {
        href: `/marketplace?type=service${demoParam}`,
        label: "Explore Services",
        title: "Browse verified student services on campus",
      }
    : {
        href: session.isAuthenticated ? "/sell" : "/login?next=%2Fsell",
        label: "Start Selling",
        title: session.isAuthenticated
          ? "Create a campus listing or manage your storefront"
          : "Sign in with your UMS student email to start selling",
      };

  function handleSubmit(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const trimmed = query.trim();
    const params = new URLSearchParams();
    if (trimmed) params.set("q", trimmed);
    if (useDemo) params.set("demo", "1");
    const qs = params.toString();
    router.push(qs ? `/marketplace?${qs}` : "/marketplace");
  }

  return (
    <section
      aria-labelledby="home-hero-heading"
      className="relative -mt-[74px] w-full overflow-hidden border-b border-[#E6E0F2]/80 bg-[#F5F1FB] pt-[74px]"
    >
      {/* Text-free Campus Landscape Illustration */}
      <div
        aria-hidden="true"
        className="pointer-events-none absolute inset-0 select-none"
      >
        <picture>
          {/* Narrower banners crop the side subjects out of the coastal artwork. */}
          <source media="(min-width: 1280px)" srcSet="/images/home/hero-campus-v4.webp" />
          <Image
            src="/images/home/hero-campus-v3.jpg"
            alt=""
            fill
            loading="eager"
            fetchPriority="high"
            sizes="100vw"
            className="object-cover object-bottom xl:object-[50%_92%]"
          />
        </picture>
        {/* Subtle centered readability wash on smaller viewports only so desktop stays crisp */}
        <div className="absolute inset-0 bg-[radial-gradient(ellipse_at_center,rgba(249,247,253,0.82)_0%,rgba(245,241,251,0.4)_52%,rgba(245,241,251,0)_85%)] lg:hidden" />
      </div>

      {/* Centered Content */}
      <div className="relative z-10 mx-auto flex min-h-[292px] w-full max-w-[1440px] flex-col items-center justify-center px-4 py-10 text-center sm:min-h-[320px] sm:px-6 sm:py-12 lg:min-h-[344px] lg:py-14">
        <p className="inline-flex items-center rounded-full bg-[#EDE5F6]/95 px-3.5 py-1 text-[11px] font-bold uppercase tracking-[0.12em] text-[#4E2A84] ring-1 ring-[#4E2A84]/10">
          BUY-U CAMPUS MARKETPLACE
        </p>

        <h1
          id="home-hero-heading"
          className="mt-3.5 max-w-[18ch] text-[32px] font-extrabold leading-[1.08] tracking-[-0.035em] text-[#14121A] sm:max-w-none sm:text-[42px] lg:text-[48px]"
        >
          What are you looking for{" "}
          <span className="relative inline-block text-[#4E2A84]">
            today?
            {/* Subtle teal underline accent matching R02 Revised */}
            <svg
              aria-hidden="true"
              viewBox="0 0 180 14"
              fill="none"
              className="pointer-events-none absolute -bottom-1.5 left-0 h-[10px] w-full sm:-bottom-2 sm:h-[12px]"
              preserveAspectRatio="none"
            >
              <path
                d="M3 9.5C48 3.5 128 2.5 177 8.5"
                stroke="#00A3A6"
                strokeWidth="4.2"
                strokeLinecap="round"
              />
            </svg>
          </span>
        </h1>

        <p className="mt-3.5 max-w-[46ch] text-[14.5px] font-normal leading-[1.5] text-[#4A4656] sm:text-[16px]">
          Everything you need, from your campus community.
        </p>

        {/* Primary Search Bar (observed by SiteHeader IntersectionObserver) */}
        <form
          id="home-hero-search"
          onSubmit={handleSubmit}
          role="search"
          aria-label="Search Buy-U campus marketplace"
          className="mt-6 flex h-[52px] w-full max-w-[640px] items-center rounded-full border border-[#E2E0EB] bg-white p-1.5 pl-4 shadow-[0_8px_28px_rgba(78,42,132,0.09)] transition-[border-color,box-shadow] duration-150 focus-within:border-[#4E2A84]/55 focus-within:shadow-[0_0_0_4px_rgba(78,42,132,0.10),0_8px_28px_rgba(78,42,132,0.12)] sm:h-[56px] sm:pl-5"
        >
          <Search
            className="mr-2.5 h-[19px] w-[19px] shrink-0 text-[#4E2A84]"
            aria-hidden="true"
          />
          <label htmlFor="home-hero-search-input" className="sr-only">
            Search products, food and services
          </label>
          {/* Hide the browser's built-in search X icon because Buy-U renders its own custom clear button below */}
          <input
            id="home-hero-search-input"
            type="search"
            enterKeyHint="search"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Search products, food and services..."
            className="min-w-0 flex-1 bg-transparent text-[14px] text-[#14121A] placeholder:text-[#767185] focus:outline-none sm:text-[15px] [&::-webkit-search-cancel-button]:appearance-none [&::-webkit-search-cancel-button]:hidden"
          />
          {query ? (
            <button
              type="button"
              onClick={() => setQuery("")}
              aria-label="Clear search query"
              className="mr-1.5 flex h-7 w-7 shrink-0 cursor-pointer items-center justify-center rounded-full text-[#6B6779] transition-colors hover:bg-[#F0EEF3] hover:text-[#14121A]"
            >
              <X className="h-4 w-4" aria-hidden="true" />
            </button>
          ) : null}
          <button
            type="submit"
            aria-label="Search marketplace"
            className="bu-press flex h-10 shrink-0 cursor-pointer items-center justify-center gap-1.5 rounded-full bg-[#4E2A84] px-5 text-[14px] font-semibold text-white shadow-[0_2px_8px_rgba(78,42,132,0.24)] transition-colors duration-150 hover:bg-[#381C63] sm:h-11 sm:px-6"
          >
            <Search className="h-4 w-4" aria-hidden="true" />
            <span className="sr-only sm:not-sr-only">Search</span>
          </button>
        </form>

        {/* Secondary Text Actions */}
        <div className="mt-4 flex flex-wrap items-center justify-center gap-x-4 gap-y-2 text-[13.5px] font-semibold">
          <Link
            href={`/marketplace${demoOnly}`}
            className="group inline-flex items-center gap-1.5 text-[#4E2A84] transition-colors duration-150 hover:text-[#381C63]"
          >
            <span>Explore Marketplace</span>
            <ArrowRight
              className="h-3.5 w-3.5 transition-transform duration-150 group-hover:translate-x-0.5"
              aria-hidden="true"
            />
          </Link>

          <span
            className="h-3.5 w-px bg-[#D5CFE3]"
            aria-hidden="true"
          />

          <Link
            href={secondaryAction.href}
            title={secondaryAction.title}
            className="group inline-flex items-center gap-1.5 text-[#4A4656] transition-colors duration-150 hover:text-[#4E2A84]"
          >
            <span>{secondaryAction.label}</span>
            <ArrowRight
              className="h-3.5 w-3.5 transition-transform duration-150 group-hover:translate-x-0.5"
              aria-hidden="true"
            />
          </Link>
        </div>
      </div>
    </section>
  );
}
