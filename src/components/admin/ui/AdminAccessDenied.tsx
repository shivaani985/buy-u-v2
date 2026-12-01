import Link from "next/link";
import { ShieldAlert } from "lucide-react";

export function AdminAccessDenied() {
  return (
    <div className="mx-auto max-w-2xl px-4 py-16">
      <div className="rounded-3xl border border-[#E6E3EE] bg-white p-8 shadow-sm">
        <span className="inline-flex h-12 w-12 items-center justify-center rounded-2xl bg-[#FEF2F2] text-[#B42318]">
          <ShieldAlert className="h-6 w-6" aria-hidden="true" />
        </span>
        <h1 className="mt-4 text-2xl font-extrabold tracking-tight text-[#14121A]">
          Administrator access required
        </h1>
        <p className="mt-2 text-sm text-[#4A4656]">
          Your signed-in account does not hold an active Buy-U administrator role.
        </p>
        <div className="mt-6 flex flex-wrap gap-3">
          <Link
            href="/"
            className="rounded-xl bg-[#4E2A84] px-4 py-2.5 text-xs font-bold text-white transition-colors hover:bg-[#3E206B]"
          >
            Return to Marketplace
          </Link>
          <Link
            href="/account"
            className="rounded-xl border border-[#D8D3E5] px-4 py-2.5 text-xs font-bold text-[#14121A] transition-colors hover:border-[#4E2A84] hover:text-[#4E2A84]"
          >
            View Account
          </Link>
        </div>
      </div>
    </div>
  );
}
