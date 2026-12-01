import { isValidUuid } from "@/lib/buyer/validation";
import { isOwnedMemberAvatarPath, MEMBER_AVATAR_BUCKET } from "@/lib/member-avatar";
import { createSupabaseServerClient } from "@/lib/supabase/server";
import { getServerServiceClient } from "@/lib/supabase/service";

export async function GET(_request: Request, { params }: { params: Promise<{ memberId: string }> }) {
  const { memberId } = await params;
  if (!isValidUuid(memberId)) return new Response(null, { status: 404 });
  const supabase = await createSupabaseServerClient();
  if (!supabase) return new Response(null, { status: 503 });
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) return new Response(null, { status: 404 });
  const { data: profile } = await supabase.from("public_profiles")
    .select("avatar_url").eq("id", memberId).maybeSingle();
  if (!isOwnedMemberAvatarPath(profile?.avatar_url, memberId)) return new Response(null, { status: 404 });
  // Only use privileged storage after checking the viewer and the referenced photo's owner.
  const service = getServerServiceClient();
  if (!service) return new Response(null, { status: 503 });
  const { data } = await service.storage.from(MEMBER_AVATAR_BUCKET).download(profile.avatar_url);
  if (!data) return new Response(null, { status: 404 });
  return new Response(data, { headers: { "Content-Type": "image/webp", "Cache-Control": "private, no-store", "X-Content-Type-Options": "nosniff" } });
}
