"use server";

import { randomUUID } from "node:crypto";
import { revalidatePath } from "next/cache";
import sharp from "sharp";
import { validatePassword } from "@/lib/auth/validation";
import { evaluateBuyerEligibility } from "@/lib/buyer/validation";
import {
  isOwnedMemberAvatarPath, MAX_CROPPED_AVATAR_BYTES, MEMBER_AVATAR_BUCKET, MEMBER_AVATAR_MIME_TYPES,
} from "@/lib/member-avatar";
import { createSupabaseServerClient, getSessionSummary } from "@/lib/supabase/server";
import { getServerServiceClient } from "@/lib/supabase/service";

export async function saveMemberAvatar(form: FormData) {
  const eligibility = evaluateBuyerEligibility(await getSessionSummary());
  if (!eligibility.eligible || !eligibility.userId) return { ok: false, message: "A verified UMS member account is required." };
  const id = eligibility.userId;
  const supabase = await createSupabaseServerClient();
  const storageClient = getServerServiceClient();
  if (!supabase || !storageClient) return { ok: false, message: "Profile photos are temporarily unavailable." };
  const readProfile = () => supabase.from("profiles").select("avatar_url").eq("id", id).maybeSingle();
  const before = await readProfile();
  if (before.error || !before.data) return { ok: false, message: "Could not load your current photo." };
  const previous: string | null = before.data.avatar_url;
  const bucket = storageClient.storage.from(MEMBER_AVATAR_BUCKET);

  let next: string | null = null;
  if (form.get("remove") !== "true") {
    const file = form.get("photo");
    if (!(file instanceof File) || !MEMBER_AVATAR_MIME_TYPES.includes(file.type) ||
        file.size === 0 || file.size > MAX_CROPPED_AVATAR_BYTES) {
      return { ok: false, message: "Choose a cropped JPG, PNG or WebP under 900 KB." };
    }
    let bytes: Buffer;
    try {
      const image = sharp(Buffer.from(await file.arrayBuffer()), { limitInputPixels: 1024 * 1024 });
      const meta = await image.metadata();
      if (!["jpeg", "png", "webp"].includes(meta.format ?? "") || (meta.pages ?? 1) !== 1) {
        return { ok: false, message: "Choose a valid still JPG, PNG or WebP image." };
      }
      bytes = await image.rotate().resize(320, 320).webp({ quality: 86 }).toBuffer();
    } catch {
      return { ok: false, message: "This image could not be read. Choose another photo." };
    }
    next = id + "/" + randomUUID() + ".webp";
    const upload = await bucket.upload(next, bytes, { contentType: "image/webp", upsert: false });
    if (upload.error) return { ok: false, message: "Could not upload your photo. Try again." };
  }

  let update = supabase.from("profiles").update({ avatar_url: next, updated_at: new Date().toISOString() }).eq("id", id);
  update = previous === null ? update.is("avatar_url", null) : update.eq("avatar_url", previous);
  const result = await update.select("id").maybeSingle();
  if (result.error || !result.data) {
    // A lost response can follow a committed update. Never delete a referenced photo.
    const current = await readProfile();
    if (current.error || !current.data || current.data.avatar_url !== next) {
      if (next && !current.error && current.data) {
        await bucket.remove([next]).catch(() => undefined);
      }
      return { ok: false, message: "Could not confirm the photo change. Refresh and try again." };
    }
  }
  if (isOwnedMemberAvatarPath(previous, id) && previous !== next) {
    await bucket.remove([previous]).catch(() => undefined);
  }
  revalidatePath("/", "layout");
  return { ok: true, message: next ? "Profile photo saved." : "Profile photo removed." };
}

export async function changeMemberPassword(form: FormData) {
  const current = String(form.get("currentPassword") ?? "");
  const password = String(form.get("newPassword") ?? "");
  const confirmation = String(form.get("confirmPassword") ?? "");
  if (!current) return { ok: false, message: "Enter your current password." };
  const invalid = validatePassword(password);
  if (invalid) return { ok: false, message: invalid };
  if (password !== confirmation) return { ok: false, message: "New passwords do not match." };
  if (current === password) return { ok: false, message: "Choose a different new password." };
  const eligibility = evaluateBuyerEligibility(await getSessionSummary());
  if (!eligibility.eligible) return { ok: false, message: "A verified UMS member account is required." };
  const supabase = await createSupabaseServerClient();
  if (!supabase) return { ok: false, message: "Password change is temporarily unavailable." };

  const { data: { user } } = await supabase.auth.getUser();
  if (!user?.email || user.id !== eligibility.userId) return { ok: false, message: "Sign in again and retry." };
  // Supabase verifies the current password and provides a recent authenticated session.
  const verification = await supabase.auth.signInWithPassword({ email: user.email, password: current });
  if (verification.error || verification.data.user?.id !== user.id) {
    return { ok: false, message: "Could not verify your current password. Check it and try again." };
  }
  const { error } = await supabase.auth.updateUser({ password, current_password: current });
  if (error) return { ok: false, message: "Could not change your password. Choose another password or try again." };
  return { ok: true, message: "Password changed." };
}

export async function saveMemberInterests(selected: string[]) {
  if (!Array.isArray(selected) || selected.some((id) => typeof id !== "string") || selected.length > 100) {
    return { ok: false, message: "Choose valid marketplace categories." };
  }
  if (!evaluateBuyerEligibility(await getSessionSummary()).eligible) return { ok: false, message: "A verified UMS member account is required." };
  const supabase = await createSupabaseServerClient();
  if (!supabase) return { ok: false, message: "Interests are temporarily unavailable." };
  const { error } = await supabase.rpc("save_member_category_interests", { p_category_ids: selected });
  if (error) return { ok: false, message: "Could not save your interests. Try again." };
  revalidatePath("/account");
  revalidatePath("/");
  return { ok: true, message: "Interests saved." };
}
