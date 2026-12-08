import type { Metadata } from "next";
import Link from "next/link";
import { LogIn, LogOut, ShieldCheck, UserPlus } from "lucide-react";
import { signOutAction } from "@/app/auth/actions";
import {
  MyAccountWorkspace,
  type BlockedMemberItem,
} from "@/components/account/MyAccountWorkspace";
import { evaluateBuyerEligibility } from "@/lib/buyer/validation";
import { formatShortDate } from "@/lib/format";
import { memberAvatarSrc } from "@/lib/member-avatar";
import { createSupabaseServerClient, getSessionSummary } from "@/lib/supabase/server";
import { getServerServiceClient } from "@/lib/supabase/service";

export const dynamic = "force-dynamic";

export const metadata: Metadata = {
  title: "My Account",
  description:
    "Manage your Buy-U personal profile, verified UMS identity, security, interests, and blocked members.",
};

export default async function AccountPage() {
  const session = await getSessionSummary();

  if (!session.isAuthenticated) {
    return (
      <div className="min-h-[calc(100vh-4rem)] bg-[#F7F7F9]">
        <div className="mx-auto w-full max-w-[960px] px-4 py-12 sm:px-6 lg:px-10">
          <div className="rounded-[24px] border border-[#E2E0EB] bg-white p-7 shadow-[0_1px_4px_rgba(20,18,26,0.03)] sm:p-10">
            <p className="text-[11px] font-semibold uppercase tracking-[0.12em] text-[#4E2A84]">
              Buy-U Account
            </p>
            <h1 className="mt-1.5 text-[28px] font-bold tracking-[-0.025em] text-[#14121A] sm:text-[34px]">
              Sign in to manage your account
            </h1>
            <p className="mt-2.5 max-w-[58ch] text-sm leading-relaxed text-[#4A4656]">
              Use your verified Universiti Malaysia Sabah account to manage your
              profile, password, marketplace interests, and blocked members.
              Students sign in with{" "}
              <code className="rounded bg-[#EDE5F6] px-1.5 py-0.5 font-mono text-xs font-semibold text-[#4E2A84]">
                @iluv.ums.edu.my
              </code>{" "}
              and staff use{" "}
              <code className="rounded bg-[#DDF5F2] px-1.5 py-0.5 font-mono text-xs font-semibold text-[#008386]">
                @ums.edu.my
              </code>
              .
            </p>

            <div className="mt-6 flex flex-wrap gap-3">
              <Link
                href="/login"
                className="bu-press inline-flex min-h-11 items-center gap-2 rounded-xl bg-[#4E2A84] px-5 py-2.5 text-sm font-semibold text-white transition-colors hover:bg-[#381C63] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#4E2A84]"
              >
                <LogIn className="h-4 w-4" aria-hidden="true" />
                <span>Sign In</span>
              </Link>
              <Link
                href="/register"
                className="inline-flex min-h-11 items-center gap-2 rounded-xl border border-[#E2E0EB] bg-white px-5 py-2.5 text-sm font-semibold text-[#14121A] transition-colors hover:border-[#CFCBD9] hover:bg-[#F7F7F9] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#4E2A84]"
              >
                <UserPlus className="h-4 w-4" aria-hidden="true" />
                <span>Create Account</span>
              </Link>
            </div>
          </div>
        </div>
      </div>
    );
  }

  const profile = session.profile;
  const member = evaluateBuyerEligibility(session);

  let categories: Array<{ id: string; name: string }> | null = null;
  let interests: string[] = [];
  const memberClient = member.eligible ? await createSupabaseServerClient() : null;
  if (memberClient && member.userId) {
    const [available, saved] = await Promise.all([
      memberClient
        .from("categories")
        .select("id,name")
        .eq("active", true)
        .in("kind", ["product", "service"])
        .order("sort_order")
        .order("id"),
      memberClient
        .from("user_category_interests")
        .select("category_id")
        .eq("user_id", member.userId),
    ]);
    if (!available.error && !saved.error) {
      categories = available.data ?? [];
      interests = (saved.data ?? []).map((row) => row.category_id);
    }
  }

  interface AccountExtraRow {
    bio?: string | null;
    faculty?: string | null;
    phone?: string | null;
    matric_number?: string | null;
    display_name: string | null;
  }

  let blockedUsers: BlockedMemberItem[] | null = null;
  let rawExtra: AccountExtraRow | null = null;

  const service = getServerServiceClient();
  if (service && profile?.id) {
    const [pRes, bRes] = await Promise.all([
      service
        .from("profiles")
        .select("display_name,bio,faculty,phone,matric_number")
        .eq("id", profile.id)
        .maybeSingle(),
      service
        .from("member_blocks")
        .select("blocked_id,created_at")
        .eq("blocker_id", profile.id)
        .order("created_at", { ascending: false }),
    ]);

    rawExtra = pRes.error ? null : (pRes.data as AccountExtraRow | null);

    if (!bRes.error) {
      const bRows = bRes.data ?? [];
      blockedUsers = bRows.map((b) => ({
        id: b.blocked_id,
        displayName: "UMS Member",
        avatarUrl: null,
      }));
    }

    if (blockedUsers?.length) {
      const { data: bProfs } = await service
        .from("public_profiles")
        .select("id,display_name,avatar_url")
        .in(
          "id",
          blockedUsers.map((b) => b.id)
        );
      const profMap = new Map(
        (bProfs ?? []).map((p) => [
          p.id,
          {
            name: p.display_name?.trim() || "UMS Member",
            avatarUrl: memberAvatarSrc(p.id, p.avatar_url),
          },
        ])
      );
      blockedUsers = blockedUsers.map((b) => {
        const info = profMap.get(b.id);
        return {
          id: b.id,
          displayName: info?.name ?? "UMS Member",
          avatarUrl: info?.avatarUrl ?? null,
        };
      });
    }
  }

  const role = (profile?.university_role ?? "member").toLowerCase();
  const isStudent = role === "student";
  const isStaff = role === "staff";
  const status = (profile?.status ?? "unknown").toLowerCase();
  const displayName =
    profile?.display_name ||
    profile?.full_name ||
    session.email?.split("@")[0] ||
    "UMS Member";

  return (
    <div className="min-h-[calc(100vh-4rem)] bg-[#F7F7F9]">
      <div className="mx-auto w-full max-w-[1060px] px-4 py-8 sm:px-6 lg:px-10">
        <header className="mb-6 flex flex-wrap items-end justify-between gap-4">
          <div className="min-w-0">
            <p className="text-[11px] font-semibold uppercase tracking-[0.12em] text-[#4E2A84]">
              Buy-U Account
            </p>
            <h1 className="mt-1 text-[28px] font-bold tracking-[-0.025em] text-[#14121A] sm:text-[34px]">
              My Account
            </h1>
          </div>

          {session.isActiveAdmin ? (
            <Link
              href="/admin"
              className="inline-flex min-h-10 items-center gap-1.5 rounded-xl border border-[#4E2A84]/30 bg-[#EDE5F6] px-4 py-2 text-xs font-semibold text-[#4E2A84] transition-colors hover:bg-[#4E2A84] hover:text-white focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#4E2A84] sm:text-sm"
            >
              <ShieldCheck className="h-4 w-4" aria-hidden="true" />
              <span>Admin Console</span>
            </Link>
          ) : null}
        </header>

        <MyAccountWorkspace
          signOutSlot={
            <form action={signOutAction}>
              <button
                type="submit"
                className="flex min-h-10 w-full cursor-pointer items-center gap-2.5 rounded-xl px-3.5 py-2 text-left text-sm font-semibold text-[#6B6779] transition-colors hover:bg-[#FEF2F2] hover:text-[#B42318] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#4E2A84]"
              >
                <LogOut className="h-4 w-4 shrink-0" aria-hidden="true" />
                <span>Sign Out</span>
              </button>
            </form>
          }
          profile={{
            displayName,
            fullName: profile?.full_name || displayName,
            email: session.email || "—",
            role,
            isStudent,
            isStaff,
            status,
            isEmailVerified: session.isEmailVerified,
            memberSince: profile?.created_at
              ? formatShortDate(profile.created_at)
              : "Verified member",
            avatarUrl: profile
              ? memberAvatarSrc(profile.id, profile.avatar_url)
              : null,
            matricNumber: rawExtra?.matric_number ?? null,
            faculty: rawExtra?.faculty ?? profile?.faculty ?? null,
          }}
          editableProfile={
            rawExtra
              ? {
                  displayName: rawExtra.display_name ?? "",
                  bio: rawExtra.bio ?? "",
                  faculty: rawExtra.faculty ?? "",
                  phone: rawExtra.phone ?? "",
                }
              : null
          }
          canEditPersonal={member.eligible}
          canSetMatric={
            isStudent &&
            session.isEmailVerified &&
            session.isActiveMember &&
            rawExtra?.matric_number === null
          }
          canUnblock={
            session.isEmailVerified &&
            session.isActiveMember &&
            (isStudent || isStaff)
          }
          categories={categories}
          initialInterests={interests}
          blockedUsers={blockedUsers}
        />
      </div>
    </div>
  );
}
