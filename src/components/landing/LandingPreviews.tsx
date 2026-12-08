"use client";

import { useRef } from "react";
import Link from "next/link";
import Image from "next/image";
import { ArrowRight, ChevronLeft, ChevronRight, LockKeyhole, X } from "lucide-react";
import type { LandingPreview } from "@/lib/landing-preview";
import styles from "./landing.module.css";

const money = new Intl.NumberFormat("en-MY", { style: "currency", currency: "MYR" });

export function LandingPreviews({ previews }: { previews: LandingPreview[] }) {
  const row = useRef<HTMLUListElement>(null);
  const dialog = useRef<HTMLDialogElement>(null);
  const opener = useRef<HTMLButtonElement>(null);

  function open(button: HTMLButtonElement) {
    opener.current = button;
    dialog.current?.showModal();
  }

  function move(direction: number) {
    const list = row.current;
    const width = list?.firstElementChild?.getBoundingClientRect().width ?? 180;
    list?.scrollBy({ left: direction * (width + 12),
      behavior: window.matchMedia("(prefers-reduced-motion: reduce)").matches ? "instant" : "smooth" });
  }

  return (
    <>
      <section id="discover" aria-labelledby="landing-discover" className={styles.discover}>
        <div className={styles.discoverIntro}>
          <p className={styles.eyebrow}>A glimpse inside Buy-U</p>
          <h2 id="landing-discover">Great finds are <span className={styles.accent}>closer than you</span> think.</h2>
          <p className={styles.discoverDescription}>Discover what your campus community is creating, selling and sharing.</p>
          <button type="button" className={styles.primary} aria-haspopup="dialog" onClick={(event) => open(event.currentTarget)}>
            Unlock the Marketplace <ArrowRight size={18} aria-hidden="true" />
          </button>
        </div>
        {previews.length ? (
          <div className={styles.previewArea}>
            <ul className={styles.previewRow} ref={row} aria-label="Marketplace previews">
              {previews.map((item) => {
                const price = (item.fromPrice ? "From " : "") + money.format(item.priceSen / 100);
                return (
                  <li key={item.image}>
                    <button type="button" className={styles.previewCard}
                      aria-label={`${item.title}, ${item.category}, ${price}`}
                      onClick={(event) => open(event.currentTarget)} aria-haspopup="dialog">
                      <span className={styles.previewImage}>
                        <Image unoptimized fill sizes="185px" src={item.image} alt="" />
                      </span>
                      <span className={styles.previewCategory} data-category={item.category}>{item.category}</span>
                      <span className={styles.previewTitle}>{item.title}</span>
                      <span className={styles.previewPrice}>{price}</span>
                    </button>
                  </li>
                );
              })}
            </ul>
            {previews.length > 1 && (
              <div className={styles.previewControls}>
                <button type="button" aria-label="Previous listings" onClick={() => move(-1)}><ChevronLeft size={19} aria-hidden="true" /></button>
                <button type="button" aria-label="Next listings" onClick={() => move(1)}><ChevronRight size={19} aria-hidden="true" /></button>
              </div>
            )}
          </div>
        ) : <p className={styles.previewEmpty}>Marketplace previews are unavailable right now.</p>}
      </section>

      <dialog ref={dialog} className={styles.modal} aria-labelledby="landing-modal-title"
        aria-describedby="landing-modal-description" onClose={() => opener.current?.focus()}
        onClick={(event) => { if (event.target === event.currentTarget) dialog.current?.close(); }}>
        <div className={styles.modalInner}>
          <button type="button" className={styles.modalClose} aria-label="Close"
            onClick={() => dialog.current?.close()} autoFocus><X size={22} aria-hidden="true" /></button>
          <LockKeyhole className={styles.modalIcon} size={24} aria-hidden="true" />
          <h2 id="landing-modal-title">Your campus marketplace awaits.</h2>
          <p id="landing-modal-description">Join Buy-U to discover more listings, connect with sellers and be part of your campus community.</p>
          <div className={styles.modalActions}>
            <Link href="/register" className={styles.primary}>Create an Account</Link>
            <Link href="/login" className={styles.secondary}>Log In</Link>
          </div>
          <button type="button" className={styles.textButton} onClick={() => dialog.current?.close()}>Continue exploring</button>
        </div>
      </dialog>
    </>
  );
}
