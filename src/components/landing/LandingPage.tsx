import Image from "next/image";
import Link from "next/link";
import { Instrument_Serif } from "next/font/google";
import { Fragment } from "react";
import { ArrowRight, ChevronDown, CreditCard, Handshake, MailCheck, MapPin, Search, ShieldCheck, ShoppingBag, Sprout, Users } from "lucide-react";
import type { LandingPreview } from "@/lib/landing-preview";
import { LandingNavigation } from "./LandingNavigation";
import { LandingPreviews } from "./LandingPreviews";
import styles from "./landing.module.css";

const assets = "/images/landing/";
const heroSerif = Instrument_Serif({
  subsets: ["latin"], weight: "400", style: ["normal", "italic"],
  variable: "--font-landing-hero", display: "swap",
});
const heroArt = [
  ["(max-width: 600px) and (orientation: portrait)", "portrait"],
  ["(orientation: portrait)", "tablet-portrait"],
  ["(max-aspect-ratio: 3/2)", "tablet-landscape"],
  ["", "landscape"],
] as const;
const benefits = [
  [ShoppingBag, "Find what you need", "Discover campus essentials, student-made products, food and services."],
  [Sprout, "Grow your ideas", "Turn your skills, interests and creativity into a student business."],
  [Users, "Share & support", "Give unused items a second life and support your campus community."],
  [ShieldCheck, "A more accountable experience", "Connect with university-verified members using integrated transaction tools."],
] as const;
const steps = [
  [MailCheck, "Get Verified", "Register with your UMS university email and complete verification."],
  [Search, "Discover & Explore", "Browse campus essentials, food and student-made products."],
  [CreditCard, "Pay & Arrange", "Pay through FPX and arrange collection with the seller."],
  [Handshake, "Meet & Collect", "Collect your purchase on campus and confirm handover."],
] as const;
const faq = [
  ["Who can join Buy-U?", "UMS students and staff can join using their official university email. Verified students can buy and sell. Verified staff can browse and buy."],
  ["Can I start my own student business?", "Verified students can publish eligible products, campus food or services under the marketplace rules."],
  ["How do payments work?", "Paid orders use FPX through the ToyyibPay sandbox. Sandbox payments are for testing. Contact the seller to arrange collection or fulfilment after checkout."],
  ["Does Buy-U provide delivery?", "Physical purchases are collected on campus. Buy-U does not provide shipping, courier or doorstep delivery. Digital services follow their agreed fulfilment method."],
  ["What platform fees apply?", "The buyer pays RM1.00 per FPX checkout, even when it includes multiple items or sellers. Sellers pay a 2% commission on applicable sales."],
  ["How do Free Items work?", "Members can use the Free Items noticeboard to give away or find unused items. Free Items are shared without payment and follow the noticeboard’s pickup arrangements."],
  ["What happens if there is a problem with my purchase?", "Eligible buyers and sellers can open a dispute from their order. Buy-U administrators review the information and record a decision under the existing order and refund rules."],
] as const;

export function LandingPage({ previews }: { previews: LandingPreview[] }) {
  return (
    <div className={styles.page}>
      <LandingNavigation />
      <section className={`${styles.hero} ${heroSerif.variable}`} aria-labelledby="landing-title">
        <picture className={styles.heroVisual}>
          {heroArt.map(([media, name]) => (
            <Fragment key={name}>
              <source media={media || undefined} type="image/avif" srcSet={`${assets}hero-cinematic-${name}.avif`} />
              <source media={media || undefined} type="image/webp" srcSet={`${assets}hero-cinematic-${name}.webp`} />
            </Fragment>
          ))}
          <img src={`${assets}hero-cinematic-landscape.webp`} width={1672} height={941} alt="" fetchPriority="high" />
        </picture>
        <div className={styles.heroContent}>
          <p className={styles.eyebrow}>The UMSKAL Campus Marketplace</p>
          <h1 id="landing-title">Great Things<br />Start Here.<br /><span>Beyond the Classroom.</span></h1>
          <p>Discover campus finds, support student businesses, and turn your ideas into meaningful opportunities with Buy-U.</p>
          <div className={styles.heroActions}>
            <Link href="/register" className={styles.primary}>Join Buy-U <ArrowRight size={18} aria-hidden="true" /></Link>
            <a href="#our-story" className={styles.secondary}>Discover Our Story</a>
          </div>
        </div>
        <a className={styles.heroScroll} href="#our-story">
          <span className={styles.heroScrollMouse} aria-hidden="true" />
          Scroll to Explore <ChevronDown size={20} aria-hidden="true" />
        </a>
      </section>
      <div className={styles.sections}>
        <section id="our-story" aria-labelledby="story-heading" className={styles.story}>
          <figure className={styles.storyPhoto}>
            <Image src={assets + "story-student-exchange.webp"} width={1448} height={1086} sizes="(max-width: 710px) 90vw, 44vw"
              alt="Illustrated campus scene of three students exchanging books" />
          </figure>
          <div>
            <p className={styles.eyebrow}>Why we created Buy-U</p>
            <h2 id="story-heading">Bringing our campus<br className={styles.storyBreak} /> closer together.</h2>
            <p>Campus life is more than classes. It’s about sharing, creating opportunities and supporting one another.</p>
            <p>Buy-U brings campus buying, selling and resource sharing together, giving students a place to explore entrepreneurship and put their ideas into practice.</p>
          </div>
        </section>
        <section aria-labelledby="benefits-heading" className={styles.benefits}>
          <div>
            <p className={styles.eyebrow}>More than a marketplace</p>
            <h2 id="benefits-heading">A space for students, by students.</h2>
            <Link href="/register" className={styles.primary}>Start Your Journey <ArrowRight size={18} aria-hidden="true" /></Link>
          </div>
          <ul className={styles.benefitCards}>
            {benefits.map(([Icon, title, text]) => (
              <li key={title}>
                <span className={styles.icon}><Icon size={26} aria-hidden="true" /></span>
                <h3>{title}</h3>
                <p>{text}</p>
              </li>
            ))}
          </ul>
        </section>

        <LandingPreviews previews={previews} />

        <section id="how-it-works" aria-labelledby="how-heading" className={styles.how}>
          <div className={styles.howIntro}>
            <p className={styles.eyebrow}>Simple. Local. Connected.</p>
            <h2 id="how-heading">How Buy-U works.</h2>
          </div>
          <ol>
            {steps.map(([Icon, title, text], index) => (
              <li key={title}>
                <span className={styles.icon}><Icon size={30} aria-hidden="true" /></span>
                <div>
                  <h3><span aria-hidden="true">{String(index + 1).padStart(2, "0")}</span> {title}</h3>
                  <p>{text}</p>
                </div>
              </li>
            ))}
          </ol>
          <div className={styles.platformInfo}>
            <div className={styles.handover}>
              <span className={styles.icon}><MapPin size={30} aria-hidden="true" /></span>
              <div>
                <h3>Campus handover only.</h3>
                <p>No shipping or courier delivery.</p>
              </div>
            </div>
            <div className={styles.fees}>
              <h3>Platform fees</h3>
              <dl>
                <div><dt>Buyer fee per FPX checkout</dt><dd>RM1.00</dd></div>
                <div><dt>Seller commission on applicable sales</dt><dd>2%</dd></div>
              </dl>
              <p>ToyyibPay sandbox for testing.</p>
            </div>
          </div>
        </section>

        <section id="faq" aria-labelledby="faq-heading" className={styles.faq}>
          <h2 id="faq-heading">A few things to know.</h2>
          <div>
            {faq.map(([question, answer]) => <details key={question}><summary>{question}</summary><p>{answer}</p></details>)}
          </div>
        </section>
      </div>
      <section className={styles.finalCta} aria-labelledby="join-heading">
        <div className={styles.sunset}>
          <Image src={assets + "coastal-sunset.webp"} fill sizes="(max-width: 670px) 100vw, 68vw" alt="Illustrative sunset over a tropical shoreline" />
        </div>
        <div className={styles.finalContent}>
          <h2 id="join-heading">Be part of a<br />campus movement.</h2>
          <p>Buy, sell, share and build something of your own with the UMSKAL community.</p>
          <Link href="/register" className={styles.secondary}>Join Buy-U Today <ArrowRight size={18} aria-hidden="true" /></Link>
        </div>
      </section>
    </div>
  );
}
