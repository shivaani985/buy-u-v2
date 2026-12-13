"use client";

import { useState } from "react";
import Image from "next/image";
import Link from "next/link";
import { ArrowRight, CirclePlay } from "lucide-react";
import styles from "./seller-cta.module.css";

const artwork = "/images/home/seller-cta-";

// UI: HOMEPAGE CTA BANNER — Pill-shaped student & staff promo banner (edit heading, buttons and Yubi mascot here)
// Staff stay buyers only; student selling links are only shown when marketplaceHref is not passed.
export function SellerCta({ marketplaceHref }: { marketplaceHref?: string }) {
  const [guideOpen, setGuideOpen] = useState(false);

  return (
    <section
      className={`${styles.banner} ${guideOpen ? styles.bannerExpanded : ""}`}
      aria-labelledby="seller-cta-heading"
    >
      <svg
        className={`${styles.sparkle} ${styles.sparkleLeft}`}
        viewBox="0 0 24 24"
        fill="currentColor"
        aria-hidden="true"
      >
        <path d="M12 2L14.4 9.6L22 12L14.4 14.4L12 22L9.6 14.4L2 12L9.6 9.6Z" />
      </svg>
      <svg
        className={`${styles.sparkle} ${styles.sparkleRight}`}
        viewBox="0 0 24 24"
        fill="currentColor"
        aria-hidden="true"
      >
        <path d="M12 2L14.4 9.6L22 12L14.4 14.4L12 22L9.6 14.4L2 12L9.6 9.6Z" />
      </svg>

      <div className={styles.inner}>
        <div className={styles.copy}>
          <p className={styles.eyebrow}>
            {marketplaceHref ? "SUPPORT STUDENT ENTREPRENEURSHIP" : "START SELLING ON BUY-U"}
          </p>
          <h2 id="seller-cta-heading" className={styles.heading}>
            {marketplaceHref ? "Support student businesses on campus." : <>Turn your extra items into <em>opportunity.</em></>}
          </h2>
          <p className={styles.description}>
            {marketplaceHref
              ? "Discover products, food, and services offered by the UMSKAL student community."
              : "List textbooks, snacks, handmade items and campus services for the UMSKAL community."}
          </p>
          <div className={styles.actions}>
            <Link href={marketplaceHref ?? "/sell"} className={`bu-press ${styles.action} ${styles.primary}`}>
              {marketplaceHref ? "Explore Marketplace" : "Start Selling"} <ArrowRight size={18} aria-hidden="true" />
            </Link>
            {!marketplaceHref && <button
              type="button"
              className={`bu-press ${styles.action} ${styles.secondary}`}
              aria-expanded={guideOpen}
              aria-controls="seller-cta-guide"
              onClick={() => setGuideOpen((open) => !open)}
            >
              <CirclePlay size={19} aria-hidden="true" /> How It Works
            </button>}
          </div>
        </div>

        <Image
          src={`${artwork}mascot.webp`}
          alt=""
          width={1000}
          height={900}
          unoptimized
          loading="lazy"
          className={styles.mascot}
        />

        {!marketplaceHref && <ol id="seller-cta-guide" className={styles.guide} hidden={!guideOpen}>
          <li><strong>Create a listing.</strong> Add details, photos and pricing for your item or service.</li>
          <li><strong>Receive orders.</strong> Track purchases and service orders in Seller Hub.</li>
          <li><strong>Fulfil the order.</strong> Arrange campus collection or complete the agreed service.</li>
          <li><strong>Track earnings.</strong> Eligible earnings become available after buyer protection. Withdrawals are simulated.</li>
        </ol>}
      </div>
    </section>
  );
}
