import type { EmailOtpType } from "@supabase/supabase-js";
import { NextResponse, type NextRequest } from "next/server";
import { sanitizeNextPath } from "@/lib/auth/validation";
import { createSupabaseServerClient } from "@/lib/supabase/server";

/**
 * Handles Supabase Auth email verification, PKCE OAuth/magic-link codes,
 * and password recovery callbacks.
 */
// LOGIC: SIGNUP & RECOVERY CALLBACK — Verifies Supabase email links; signup flow clears the session so users sign in manually
export async function GET(request: NextRequest) {
  const { searchParams, origin } = new URL(request.url);
  const code = searchParams.get("code");
  const tokenHash = searchParams.get("token_hash");
  const type = searchParams.get("type") as EmailOtpType | null;
  const next = sanitizeNextPath(searchParams.get("next"), "/account");

  const supabase = await createSupabaseServerClient();
  if (!supabase) {
    return NextResponse.redirect(`${origin}/login?error=unconfigured`);
  }

  const invalidLink = () =>
    NextResponse.redirect(
      `${origin}/login?error=${encodeURIComponent(
        "Verification link is invalid or has expired. Please request a new link."
      )}`
    );

  if (searchParams.get("flow") === "signup" || (!code && type === "signup")) {
    if (code || !tokenHash || type !== "signup") return invalidLink();

    const { data, error } = await supabase.auth.verifyOtp({
      type: "signup",
      token_hash: tokenHash,
    });
    if (error || !data.user?.email_confirmed_at || data.session?.user.id !== data.user.id) {
      return invalidLink();
    }

    const { error: signOutError } = await supabase.auth.signOut({ scope: "local" });
    if (signOutError) {
      return NextResponse.redirect(
        `${origin}/login?error=${encodeURIComponent(
          "Your email is confirmed, but we could not finish signing you out. Please try signing out before signing in again."
        )}`
      );
    }

    const response = NextResponse.redirect(`${origin}/login?verified=1`);
    response.headers.set("Referrer-Policy", "no-referrer");
    response.cookies.set("buyu-signup-confirmed", "1", {
      httpOnly: true,
      secure: new URL(origin).protocol === "https:",
      sameSite: "lax",
      path: "/login",
      maxAge: 120,
    });
    return response;
  }

  if (code) {
    const { error } = await supabase.auth.exchangeCodeForSession(code);
    if (!error) {
      return NextResponse.redirect(`${origin}${next}`);
    }
  } else if (tokenHash && type) {
    const { error } = await supabase.auth.verifyOtp({
      type,
      token_hash: tokenHash,
    });
    if (!error) {
      return NextResponse.redirect(`${origin}${next}`);
    }
  }

  return invalidLink();
}
