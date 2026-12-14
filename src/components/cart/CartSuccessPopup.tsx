"use client";

import { useEffect, useState } from "react";
import styles from "./CartSuccessPopup.module.css";

const CART_SUCCESS_EVENT = "buyu:cart-add-success";
const POPUP_LIFETIME_MS = 2020;

export function announceCartAddSuccess() {
  window.dispatchEvent(new Event(CART_SUCCESS_EVENT));
}

// FYP viva: One transient overlay for every successful Add to Cart entry point.
export function CartSuccessPopup() {
  const [active, setActive] = useState<number | null>(null);

  useEffect(() => {
    let sequence = 0;
    let dismissal: number | undefined;

    function show() {
      window.clearTimeout(dismissal);
      setActive(++sequence);
      dismissal = window.setTimeout(() => setActive(null), POPUP_LIFETIME_MS);
    }

    window.addEventListener(CART_SUCCESS_EVENT, show);
    return () => {
      window.removeEventListener(CART_SUCCESS_EVENT, show);
      window.clearTimeout(dismissal);
    };
  }, []);

  return (
    <>
      <div role="status" aria-atomic="true" className="sr-only">
        {active !== null ? <span key={active}>Added to cart!</span> : null}
      </div>
      {active !== null ? (
        <div key={active} aria-hidden="true" className={styles.overlay}>
          <div className={styles.backdrop} />
          <div className={styles.popup} data-cart-success>
            <svg viewBox="0 0 128 112" className={styles.illustration}>
              <circle cx="64" cy="57" r="48" fill="var(--bu-purple-soft)" />

              <g className={styles.parcel}>
                <rect x="52" y="32" width="28" height="28" rx="4"
                  fill="var(--bu-warning-soft)" stroke="var(--bu-warning)" strokeWidth="2" />
                <path d="M62 32h8v13h-8z" fill="var(--bu-warning)" fillOpacity=".36" />
                <path d="M57 52h6" stroke="var(--bu-warning)" strokeWidth="1.5" strokeLinecap="round" />
              </g>

              <g className={styles.cart} stroke="var(--bu-purple)" strokeWidth="3.5"
                strokeLinecap="round" strokeLinejoin="round">
                <path d="M38 48h58l-10 24H45z" fill="var(--bu-card)" fillOpacity=".70" />
                <path d="M23 39h10l12 39h41M55 51l4 18m16-18-2 18" fill="none" />
                <circle cx="49" cy="88" r="6" fill="var(--bu-card)" />
                <circle cx="82" cy="88" r="6" fill="var(--bu-card)" />
              </g>

              <g className={styles.sparkles} fill="none" strokeLinecap="round" strokeWidth="2">
                <path d="M31 18v8m-4-4h8M102 26v8m-4-4h8" stroke="var(--bu-purple)" />
                <path d="M112 46v6m-3-3h6M22 65v6m-3-3h6" stroke="var(--bu-teal-dark)" />
                <circle cx="45" cy="25" r="1" fill="var(--bu-teal)" stroke="none" />
                <circle cx="92" cy="17" r="1.4" fill="var(--bu-purple)" stroke="none" />
              </g>

              <g className={styles.check}>
                <circle cx="100" cy="81" r="15" fill="var(--bu-success-soft)" />
                <circle cx="100" cy="81" r="12" fill="var(--bu-success)" />
                <path d="M94 81l4 4 8-9" stroke="var(--bu-card)" strokeWidth="2.5"
                  fill="none" strokeLinecap="round" strokeLinejoin="round" />
              </g>
            </svg>
            <div className={styles.message}>
              <p className={styles.title}>Added to cart!</p>
              <p className={styles.subtitle}>You&apos;re one step closer.</p>
            </div>
          </div>
        </div>
      ) : null}
    </>
  );
}
