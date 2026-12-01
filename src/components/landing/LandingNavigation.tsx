"use client";

import Image from "next/image";
import Link from "next/link";
import { Menu } from "lucide-react";
import styles from "./landing.module.css";

const links = [
  ["#discover", "Discover"], ["#our-story", "Our Story"], ["#how-it-works", "How It Works"], ["#faq", "FAQ"],
];

export function LandingNavigation() {
  return (
    <header className={styles.navigation}>
      <nav className={styles.navBar} aria-label="Landing navigation">
        <Link href="/" aria-label="Buy-U home" className={styles.brand}>
          <Image src="/images/logo/buyu-logo-horizontal.png" width={110} height={35} alt="Buy-U" />
        </Link>
        <span className={styles.brandDescriptor}>The UMSKAL Campus Marketplace</span>
        <div className={styles.navDesktop}>
          {links.map(([href, label]) => <a key={href} href={href}>{label}</a>)}
        </div>
        <div className={styles.navActions}>
          <Link className={styles.desktopLogin} href="/login">Log In</Link>
          <Link className={styles.navJoin} href="/register">Join Buy-U</Link>
          <details className={styles.mobileMenu} onKeyDown={(event) => {
            if (event.key === "Escape" && event.currentTarget.open) {
              event.currentTarget.open = false;
              event.currentTarget.querySelector("summary")?.focus();
            }
          }}>
            <summary aria-label="Navigation menu"><Menu size={22} aria-hidden="true" /></summary>
            <div className={styles.mobileMenuPanel}>
              {links.map(([href, label]) => <a key={href} href={href} onClick={(event) => {
                const menu = event.currentTarget.closest("details");
                if (menu) {
                  menu.open = false;
                  menu.querySelector("summary")?.focus();
                }
              }}>{label}</a>)}
              <Link href="/login">Log In</Link>
            </div>
          </details>
        </div>
      </nav>
    </header>
  );
}
