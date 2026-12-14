import type { Metadata } from "next";
import { Fraunces, Geist } from "next/font/google";
import { BuyUAssistantWidget } from "@/components/ai/BuyUAssistantWidget";
import { CartSuccessPopup } from "@/components/cart/CartSuccessPopup";
import { SiteFooter } from "@/components/layout/SiteFooter";
import { SiteHeader } from "@/components/layout/SiteHeader";
import { NotificationToastListener } from "@/components/notifications/NotificationToastListener";
import { getHeaderCounters } from "@/lib/header-counts";
import { memberAvatarSrc } from "@/lib/member-avatar";
import { getSessionSummary } from "@/lib/supabase/server";
import "./globals.css";

const geistSans = Geist({
  subsets: ["latin"],
  weight: ["400", "500", "600", "700", "800"],
  variable: "--font-geist-sans",
  display: "swap",
});

// Retained solely for legacy .font-editorial usage on unmigrated pages
const fraunces = Fraunces({
  subsets: ["latin"],
  weight: ["600", "700", "800"],
  style: ["normal", "italic"],
  variable: "--font-fraunces",
  display: "swap",
});

export const metadata: Metadata = {
  title: {
    default: "Buy-U — UMS Student Marketplace",
    template: "%s | Buy-U UMSKAL",
  },
  description:
    "Buy, sell, book student services, or share free items within the Universiti Malaysia Sabah (UMSKAL, Labuan) community.",
};

export default async function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  const session = await getSessionSummary();
  const counters = await getHeaderCounters(session);
  const role = (session.profile?.university_role ?? "").toLowerCase();
  const status = (session.profile?.status ?? "").toLowerCase();
  const isEligibleSeller =
    session.isAuthenticated &&
    session.isEmailVerified &&
    role === "student" &&
    status === "active";

  return (
    <html lang="en" className={`${geistSans.variable} ${fraunces.variable}`}>
      <body className="min-h-screen flex flex-col bg-[#F7F7F9] text-[#14121A]">
        <a
          href="#main-content"
          className="sr-only focus:not-sr-only focus:fixed focus:top-3 focus:left-3 focus:z-50 focus:rounded-md focus:bg-[#4E2A84] focus:px-4 focus:py-2 focus:text-sm focus:font-semibold focus:text-white"
        >
          Skip to main content
        </a>

        <SiteHeader
          session={session}
          cartCount={counters.cartCount}
          unreadMessageCount={counters.unreadMessageCount}
          unreadNotificationCount={counters.unreadNotificationCount}
        />

        {session.isAuthenticated && session.profile?.id ? (
          <NotificationToastListener userId={session.profile.id} />
        ) : null}

        <CartSuccessPopup />

        <main id="main-content" className="flex-1">
          {children}
        </main>

        <SiteFooter
          dataSource={session.source}
          isAuthenticated={session.isAuthenticated}
          isEligibleSeller={isEligibleSeller}
          isActiveAdmin={session.isActiveAdmin}
        />

        {session.isAuthenticated && session.isActiveMember && session.profile ? (
          <BuyUAssistantWidget
            key={session.profile.id}
            canSell={isEligibleSeller}
            userName={
              session.profile.display_name ||
              session.profile.full_name ||
              session.email ||
              "User"
            }
            userAvatarSrc={memberAvatarSrc(
              session.profile.id,
              session.profile.avatar_url
            )}
          />
        ) : null}
      </body>
    </html>
  );
}
