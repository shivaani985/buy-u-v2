import Link from "next/link";
import {
  ArrowRight,
  Lock,
  LogIn,
  Mail,
  ShieldAlert,
  Wrench,
} from "lucide-react";
import type {
  SellerEligibilityResult,
  SellerIneligibleReason,
} from "@/lib/seller/validation";

interface SellerGateProps {
  eligibility: Extract<SellerEligibilityResult, { eligible: false }>;
  nextPath: string;
}

const REASON_STYLE: Record<
  SellerIneligibleReason,
  {
    eyebrow: string;
    iconBox: string;
    pill: string;
    Icon: typeof Lock;
  }
> = {
  auth_required: {
    eyebrow: "Seller Access",
    iconBox: "bg-[#EDE5F6] text-[#4E2A84]",
    pill: "bg-[#EDE5F6] text-[#4E2A84]",
    Icon: Lock,
  },
  staff_restricted: {
    eyebrow: "UMS Staff Access",
    iconBox: "bg-[#E4F0FC] text-[#14538A]",
    pill: "bg-[#E4F0FC] text-[#14538A]",
    Icon: Wrench,
  },
  unverified_email: {
    eyebrow: "Email Verification",
    iconBox: "bg-[#FEF3E6] text-[#B54708]",
    pill: "bg-[#FEF3E6] text-[#B54708]",
    Icon: Mail,
  },
  inactive_account: {
    eyebrow: "Account Status",
    iconBox: "bg-[#FEF2F2] text-[#B42318]",
    pill: "bg-[#FEF2F2] text-[#B42318]",
    Icon: ShieldAlert,
  },
  non_student_restricted: {
    eyebrow: "Seller Eligibility",
    iconBox: "bg-[#EDE5F6] text-[#4E2A84]",
    pill: "bg-[#EDE5F6] text-[#4E2A84]",
    Icon: ShieldAlert,
  },
};

export function SellerGate({ eligibility, nextPath }: SellerGateProps) {
  const isGuest = eligibility.reason === "auth_required";
  const isStaff = eligibility.reason === "staff_restricted";
  const visual = REASON_STYLE[eligibility.reason];
  const Icon = visual.Icon;

  return (
    <div className="min-h-[calc(100vh-4rem)] bg-[#F7F7F9]">
      <div className="mx-auto flex w-full max-w-[640px] flex-col justify-center px-4 py-12 sm:px-6 sm:py-16">
        <section
          aria-labelledby="seller-gate-heading"
          className="rounded-[24px] border border-[#E2E0EB] bg-white p-7 shadow-[0_1px_4px_rgba(20,18,26,0.03)] sm:p-9"
        >
          <div className="flex items-start gap-4">
            <span
              className={`flex h-12 w-12 shrink-0 items-center justify-center rounded-2xl ${visual.iconBox}`}
              aria-hidden="true"
            >
              <Icon className="h-5 w-5" strokeWidth={2} />
            </span>

            <div className="min-w-0 flex-1">
              <span
                className={`inline-flex items-center rounded-full px-2.5 py-0.5 text-[11px] font-semibold uppercase tracking-[0.08em] ${visual.pill}`}
              >
                {visual.eyebrow}
              </span>
              <h1
                id="seller-gate-heading"
                className="mt-2 text-[22px] font-bold leading-snug tracking-[-0.025em] text-[#14121A] sm:text-[26px]"
              >
                {eligibility.title}
              </h1>
            </div>
          </div>

          <p className="mt-4 text-sm leading-relaxed text-[#4A4656] sm:text-[15px]">
            {eligibility.message}
          </p>

          <div className="mt-6 flex flex-wrap items-center gap-3 border-t border-[#ECEAF3] pt-6">
            {isGuest ? (
              <Link
                href={`/login?next=${encodeURIComponent(nextPath)}`}
                className="bu-press inline-flex min-h-11 items-center gap-2 rounded-xl bg-[#4E2A84] px-5 py-2.5 text-sm font-semibold text-white transition-colors hover:bg-[#381C63] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#4E2A84]"
              >
                <LogIn className="h-4 w-4" aria-hidden="true" />
                <span>Sign In with Student Email</span>
              </Link>
            ) : isStaff ? (
              <Link
                href="/marketplace?type=service"
                className="bu-press inline-flex min-h-11 items-center gap-2 rounded-xl bg-[#1D70B8] px-5 py-2.5 text-sm font-semibold text-white transition-colors hover:bg-[#14538A] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#1D70B8]"
              >
                <Wrench className="h-4 w-4" aria-hidden="true" />
                <span>Explore Student Services</span>
              </Link>
            ) : (
              <Link
                href="/account#identity"
                className="bu-press inline-flex min-h-11 items-center gap-2 rounded-xl bg-[#4E2A84] px-5 py-2.5 text-sm font-semibold text-white transition-colors hover:bg-[#381C63] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#4E2A84]"
              >
                <span>View Account Status</span>
                <ArrowRight className="h-4 w-4" aria-hidden="true" />
              </Link>
            )}

            <Link
              href="/marketplace"
              className="inline-flex min-h-11 items-center justify-center rounded-xl border border-[#E2E0EB] bg-white px-4 py-2.5 text-sm font-semibold text-[#14121A] transition-colors hover:border-[#CFCBD9] hover:bg-[#F7F7F9] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#4E2A84]"
            >
              Browse Marketplace
            </Link>
          </div>
        </section>
      </div>
    </div>
  );
}
