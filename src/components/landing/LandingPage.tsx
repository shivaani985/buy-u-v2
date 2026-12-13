import Image from "next/image";
import Link from "next/link";
import { Fragment, Suspense } from "react";
import { ArrowRight, CheckCircle2, ChevronDown, CreditCard, Handshake, Info, Lock, MailCheck, MapPin, Package, Search, ShieldCheck, ShoppingBag, Sprout, Users } from "lucide-react";
import { getLandingPreviews } from "@/lib/landing-preview";
import { Bone, SkeletonRegion } from "@/components/loading/Skeleton";
import { LandingNavigation } from "./LandingNavigation";
import { LandingPreviews } from "./LandingPreviews";
import styles from "./landing.module.css";

const assets = "/images/landing/";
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
  [Handshake, "Meet & Collect", "Collect your item on campus and confirm collection using your pickup PIN."],
] as const;
const handoverTips = [
  [MapPin, "Meet in a public, well-lit campus area."],
  [Package, "Inspect your item before confirming collection."],
  [Lock, "Only share your pickup PIN after receiving your item."],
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

async function MarketplacePreviews() {
  return <LandingPreviews previews={await getLandingPreviews()} />;
}

// UI: LANDING HERO, CAMPUS HANDOVER & PLATFORM FEES — Signed-out public landing page (styles in landing.module.css)
export function LandingPage() {
  return (
    <div className={styles.page}>
      <LandingNavigation />
      <section className={styles.hero} aria-labelledby="landing-title">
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
          <h1 id="landing-title">Great Things<br />{" "}Start Here.{" "}<span>Beyond the Classroom.</span></h1>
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
            <h2 id="benefits-heading">A space for students, <span className={styles.accent}>by students.</span></h2>
            <Link href="/register" className={styles.primary}>Start Your Journey <ArrowRight size={18} aria-hidden="true" /></Link>
          </div>
          <ul className={styles.benefitCards}>
            {benefits.map(([Icon, title, text]) => (
              <li key={title}>
                <span className={styles.icon}><Icon size={22} aria-hidden="true" /></span>
                <h3>{title}</h3>
                <p>{text}</p>
              </li>
            ))}
          </ul>
        </section>

        <Suspense fallback={
          <section id="discover" className={styles.discover}>
            <div className={styles.discoverIntro}>
              <p className={styles.eyebrow}>A glimpse inside Buy-U</p>
              <h2>Great finds are <span className={styles.accent}>closer than you</span> think.</h2>
            </div>
            <SkeletonRegion label="marketplace previews">
              <div className={styles.previewRow}>
                {Array.from({ length: 4 }, (_, index) => (
                  <div key={index} className={styles.previewCard}>
                    <Bone className="aspect-[4/3] w-full rounded-xl" />
                    <Bone className="h-5 w-20 rounded-full" />
                    <Bone className="h-4 w-4/5" />
                    <Bone accent className="h-4 w-1/3" />
                  </div>
                ))}
              </div>
            </SkeletonRegion>
          </section>
        }>
          <MarketplacePreviews />
        </Suspense>

        <section id="how-it-works" aria-labelledby="how-heading" className={styles.how}>
          <div className={styles.howIntro}>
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
              <div className={styles.handoverTop}>
                <span className={styles.handoverIcon}><MapPin size={22} aria-hidden="true" /></span>
                <div className={styles.handoverBody}>
                  <h3>Campus handover only.</h3>
                  <p className={styles.handoverDesc}>Collect physical purchases directly on campus.</p>
                </div>
              </div>
              <div className={styles.handoverTips}>
                <p className={styles.handoverTipsTitle}>
                  <ShieldCheck size={17} aria-hidden="true" />
                  <span>Safe pickup tips</span>
                </p>
                <ul className={styles.handoverTipsList}>
                  {handoverTips.map(([Icon, tip]) => (
                    <li key={tip}>
                      <span className={styles.handoverTipIcon}><Icon size={13} aria-hidden="true" /></span>
                      <span>{tip}</span>
                    </li>
                  ))}
                </ul>
              </div>
              <div className={styles.handoverFoot}>
                <CheckCircle2 size={16} aria-hidden="true" />
                <span>No shipping or courier delivery.</span>
              </div>
            </div>
            <div className={styles.fees}>
              <div className={styles.feesHeader}>
                <span className={styles.feesIcon}><CreditCard size={22} aria-hidden="true" /></span>
                <h3>Transparent platform fees</h3>
              </div>
              <dl className={styles.feeTiles}>
                <div className={styles.feeTileBuyer}>
                  <dt className={styles.feeLabel}>Buyers</dt>
                  <dd className={styles.feeValue}>RM1</dd>
                  <dd className={styles.feeNote}>Per FPX checkout</dd>
                </div>
                <div className={styles.feeTileSeller}>
                  <dt className={styles.feeLabel}>Sellers</dt>
                  <dd className={styles.feeValue}>2%</dd>
                  <dd className={styles.feeNote}>On applicable sales</dd>
                </div>
              </dl>
              <p className={styles.feeDisclosure}>
                <Info size={15} aria-hidden="true" />
                <span>ToyyibPay sandbox for testing.</span>
              </p>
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
