export const MEMBER_AVATAR_BUCKET = "member-avatars";
export const MAX_AVATAR_SOURCE_BYTES = 5 * 1024 * 1024;
export const MAX_CROPPED_AVATAR_BYTES = 900 * 1024;
export const MEMBER_AVATAR_MIME_TYPES = ["image/jpeg", "image/png", "image/webp"];

export function isOwnedMemberAvatarPath(value: string | null | undefined, memberId: string): value is string {
  if (!value) return false;
  const [owner, file, extra] = value.split("/");
  return owner === memberId && !extra && !!file &&
    /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}\.webp$/i.test(file) && value === owner + "/" + file;
}

export function memberAvatarSrc(memberId: string, value: string | null | undefined, visible = true) {
  return visible && isOwnedMemberAvatarPath(value, memberId)
    ? "/api/member-avatar/" + memberId + "?v=" + encodeURIComponent(value.split("/")[1] ?? "")
    : null;
}

export function memberInitials(name: string) {
  return name.trim().split(/\s+/).slice(0, 2).map((part) => Array.from(part)[0] ?? "").join("").toUpperCase() || "U";
}
