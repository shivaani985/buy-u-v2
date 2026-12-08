import type { Metadata } from "next";
import Link from "next/link";
import { redirect } from "next/navigation";
import { LogOut } from "lucide-react";
import { signOutAction } from "@/app/auth/actions";
import { AuthLayout } from "@/components/auth/AuthLayout";
import { LoginForm } from "@/components/auth/LoginForm";
import { getSessionSummary } from "@/lib/supabase/server";

export const dynamic = "force-dynamic";

export const metadata: Metadata = {
  title: "Admin Sign In",
  description: "Dedicated Buy-U administrator sign-in portal.",
};

export default async function AdminLoginPage() {
  const session = await getSessionSummary();
  if (session.isActiveAdmin) {
    redirect("/admin");
  }

  return (
    <AuthLayout
      title="Sign in to"
      accentWord="Admin Portal"
      showBrandLockup={false}
      subtitle="Use your authorized Buy-U administrator account to access the Admin Portal."
    >
      {session.isAuthenticated ? (
        <div className="space-y-4">
          <div
            role="status"
            className="rounded-xl border border-[#E2E0EB] bg-[#F8F4FC] p-4 text-sm text-[#14121A]"
          >
            <p className="font-bold text-[#4E2A84]">
              Signed in as regular UMS member ({session.email})
            </p>
            <p className="mt-1 text-[#4A4656]">
              Your marketplace session remains active. Regular student and staff
              accounts do not have administrator access.
            </p>
          </div>

          <div className="flex flex-wrap gap-3">
            <Link
              href="/marketplace"
              className="inline-flex min-h-11 items-center rounded-xl bg-[#4E2A84] px-4 text-sm font-bold text-white hover:bg-[#381C63]"
            >
              Return to Marketplace
            </Link>
            <Link
              href="/account"
              className="inline-flex min-h-11 items-center rounded-xl border border-[#D5D0E0] bg-white px-4 text-sm font-bold text-[#4E2A84] hover:bg-[#F8F4FC]"
            >
              Go to Account
            </Link>
          </div>

          <div className="border-t border-[#E2E0E8] pt-4">
            <p className="mb-2 text-xs text-[#4A4656]">
              Need to sign in with a separate administrator account?
            </p>
            <form action={signOutAction}>
              <button
                type="submit"
                className="inline-flex min-h-11 items-center gap-2 rounded-xl border border-[#D5D0E0] bg-white px-3.5 text-xs font-bold text-[#4E2A84] hover:bg-[#F8F4FC]"
              >
                <LogOut className="h-3.5 w-3.5" aria-hidden="true" />
                <span>Sign out current member session</span>
              </button>
            </form>
          </div>
        </div>
      ) : (
        <LoginForm mode="admin" />
      )}
    </AuthLayout>
  );
}
