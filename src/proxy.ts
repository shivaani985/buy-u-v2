import { createServerClient, type CookieOptions } from "@supabase/ssr";
import { NextResponse, type NextRequest } from "next/server";
import { getPublicSupabaseEnv } from "@/lib/supabase/env";
import { guestRouteAccess } from "@/lib/landing-access";

/**
 * Refreshes Supabase SSR auth cookies on each request using the publishable key.
 * Never uses service-role credentials.
 */
export async function proxy(request: NextRequest) {
  let response = NextResponse.next({ request });
  const env = getPublicSupabaseEnv();
  const access = guestRouteAccess(request.nextUrl.pathname);
  if (access === "public" && request.nextUrl.pathname.startsWith("/api/landing-preview/")) return response;

  function guestResponse() {
    if (access === "public") return response;
    if (access === "api") {
      return NextResponse.json({ error: "Sign in required." }, { status: 401, headers: { "Cache-Control": "no-store" } });
    }
    const login = new URL(access === "admin" ? "/admin/login" : "/login", request.url);
    if (access === "member") login.searchParams.set("next", request.nextUrl.pathname + request.nextUrl.search);
    const target = NextResponse.redirect(login);
    for (const cookie of response.cookies.getAll()) target.cookies.set(cookie);
    return target;
  }

  if (!env) {
    return guestResponse();
  }

  const supabase = createServerClient(env.url, env.anonKey, {
    cookies: {
      getAll() {
        return request.cookies.getAll();
      },
      setAll(
        cookiesToSet: Array<{
          name: string;
          value: string;
          options: CookieOptions;
        }>
      ) {
        cookiesToSet.forEach(({ name, value }) =>
          request.cookies.set(name, value)
        );
        response = NextResponse.next({ request });
        cookiesToSet.forEach(({ name, value, options }) =>
          response.cookies.set(name, value, options)
        );
      },
    },
  });

  // Verify the session with Auth before allowing guest-restricted routes.
  let hasUser = false;
  try {
    const {
      data: { user },
    } = await supabase.auth.getUser();
    hasUser = Boolean(user);
  } catch {
    // Handled gracefully per route.
  }

  return hasUser ? response : guestResponse();
}

export const config = {
  matcher: [
    "/((?!_next/static|_next/image|favicon.ico|images/).*)",
  ],
};
