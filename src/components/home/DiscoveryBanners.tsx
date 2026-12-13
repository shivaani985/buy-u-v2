import Image from "next/image";
import Link from "next/link";
import { ArrowRight, Briefcase, Gift } from "lucide-react";
import servicesArtwork from "../../../public/images/home/campus-services.webp";
import freeItemsArtwork from "../../../public/images/home/free-items.webp";
import styles from "./discovery-banners.module.css";

const banners = [
  {
    title: "Campus Services",
    description: "Discover student talent, from design to tutoring.",
    action: "Explore Services",
    href: "/marketplace?type=service",
    image: servicesArtwork,
    Icon: Briefcase,
    theme: styles.services,
  },
  {
    title: "Free Items",
    description: "Give, take and reuse within the UMS community.",
    action: "Explore Free Items",
    href: "/free-items",
    image: freeItemsArtwork,
    Icon: Gift,
    theme: styles.freeItems,
  },
] as const;

// UI: HOME PROMO BANNERS — Campus Services & Free Items promotional cards on signed-in homepage
export function DiscoveryBanners({ useDemo = false }: { useDemo?: boolean }) {
  return (
    <section aria-label="Campus Services and Free Items discovery" className="py-5 sm:py-6">
      <div className={styles.grid}>
        {banners.map(({ title, description, action, href, image, Icon, theme }) => (
          <Link
            key={title}
            href={useDemo ? href + (href.includes("?") ? "&demo=1" : "?demo=1") : href}
            className={`${styles.card} ${theme} group relative flex flex-col justify-center overflow-hidden border px-4 py-4 focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-[var(--bu-purple)] motion-safe:transition-shadow hover:shadow-[0_6px_18px_rgba(20,18,26,0.08)] sm:px-5 lg:px-7`}
          >
            <Image
              src={image}
              alt=""
              sizes="(min-width: 1024px) 496px, (min-width: 768px) 43vw, 86vw"
              className={styles.artwork + " motion-safe:transition-transform motion-safe:group-hover:scale-[1.02]"}
            />

            <div className="relative z-10 flex max-w-[64%] items-start gap-3 lg:max-w-[58%] lg:gap-3.5">
              <span className={styles.icon + " grid size-10 shrink-0 place-items-center rounded-2xl bg-white"}>
                <Icon className="size-5" strokeWidth={1.85} aria-hidden="true" />
              </span>
              <div className="min-w-0">
                <h2 className="text-[19px] leading-tight font-bold tracking-[-0.02em] text-[var(--bu-ink)] lg:text-[23px]">
                  {title}
                </h2>
                <p className="mt-1.5 text-[13px] leading-[1.45] text-[var(--bu-ink-secondary)] lg:text-sm">
                  {description}
                </p>
              </div>
            </div>

            <span className={styles.action + " relative z-10 mt-3.5 inline-flex h-11 w-44 max-w-full items-center justify-center gap-2 rounded-full text-[13.5px] font-semibold text-white motion-safe:transition-colors lg:ml-[54px]"}>
              {action}
              <ArrowRight className="size-4 shrink-0 motion-safe:transition-transform motion-safe:group-hover:translate-x-0.5" aria-hidden="true" />
            </span>
          </Link>
        ))}
      </div>
    </section>
  );
}
