"use client";

import {
  useActionState,
  useEffect,
  useRef,
  useState,
  type ChangeEvent,
  type FormEvent,
  type ReactNode,
} from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import {
  AlertCircle,
  Ban,
  Check,
  CheckCircle2,
  ChevronDown,
  Eye,
  EyeOff,
  GraduationCap,
  Heart,
  Lock,
  Mail,
  Pencil,
  ShieldCheck,
  SlidersHorizontal,
  Trash2,
  Upload,
  User,
  UserCheck,
} from "lucide-react";
import {
  changeMemberPassword,
  saveMemberAvatar,
  saveMemberInterests,
} from "@/app/account/personalisation-actions";
import {
  completeMatricNumberAction,
  toggleMemberBlockAction,
  updateAccountProfileAction,
} from "@/app/marketplace-actions";
import { MemberAvatar } from "@/components/shared/MemberAvatar";
import { MemberBlockDialog } from "@/components/shared/MemberBlockDialog";
import { StorefrontImageAdjustDialog } from "@/components/storefront/StorefrontImageAdjustDialog";
import { studentFacultyLabel } from "@/lib/auth/validation";
import { MAX_AVATAR_SOURCE_BYTES, MEMBER_AVATAR_MIME_TYPES } from "@/lib/member-avatar";

export type AccountSectionId =
  | "profile"
  | "identity"
  | "security"
  | "interests"
  | "blocked";

export interface BlockedMemberItem {
  id: string;
  displayName: string;
  avatarUrl: string | null;
}

export interface AccountWorkspaceProps {
  profile: {
    displayName: string;
    fullName: string;
    email: string;
    role: string;
    isStudent: boolean;
    isStaff: boolean;
    status: string;
    isEmailVerified: boolean;
    memberSince: string;
    avatarUrl: string | null;
    matricNumber: string | null;
    faculty: string | null;
  };
  editableProfile: {
    displayName: string;
    bio: string;
    faculty: string;
    phone: string;
  } | null;
  canEditPersonal: boolean;
  canSetMatric: boolean;
  canUnblock: boolean;
  categories: Array<{ id: string; name: string }> | null;
  initialInterests: string[];
  blockedUsers: BlockedMemberItem[] | null;
  signOutSlot?: ReactNode;
}

type ActionResult = { ok: boolean; message: string };

const NAV_ITEMS: Array<{
  id: AccountSectionId;
  label: string;
  icon: typeof User;
}> = [
  { id: "profile", label: "Personal Profile", icon: User },
  { id: "identity", label: "University Identity", icon: GraduationCap },
  { id: "security", label: "Security", icon: Lock },
  { id: "interests", label: "My Interests", icon: Heart },
  { id: "blocked", label: "Blocked Members", icon: Ban },
];

const inputClass =
  "w-full rounded-xl border border-[#DFDCE8] bg-white px-3.5 py-2.5 text-sm text-[#14121A] placeholder:text-[#8E899E] transition-colors focus:border-[#4E2A84] focus:outline-none focus-visible:ring-2 focus-visible:ring-[#4E2A84]/25 disabled:bg-[#F7F7F9] disabled:text-[#6B6779]";

const primaryBtnClass =
  "bu-press inline-flex min-h-10 cursor-pointer items-center justify-center gap-2 rounded-xl bg-[#4E2A84] px-5 py-2.5 text-sm font-semibold text-white transition-colors hover:bg-[#381C63] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#4E2A84] disabled:cursor-not-allowed disabled:opacity-50";

const secondaryBtnClass =
  "inline-flex min-h-10 cursor-pointer items-center justify-center gap-1.5 rounded-xl border border-[#E2E0EB] bg-white px-4 py-2 text-sm font-semibold text-[#14121A] transition-colors hover:border-[#CFCBD9] hover:bg-[#F7F7F9] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#4E2A84] disabled:cursor-not-allowed disabled:opacity-50";

function StatusBanner({ result }: { result: ActionResult | null }) {
  if (!result) return null;
  return (
    <p
      role={result.ok ? "status" : "alert"}
      className={`flex items-start gap-2 rounded-xl border px-3.5 py-2.5 text-xs font-semibold leading-relaxed ${
        result.ok
          ? "border-[#B8E3E4] bg-[#ECFDF3] text-[#027A48]"
          : "border-[#F9C6C2] bg-[#FEF2F2] text-[#B42318]"
      }`}
    >
      {result.ok ? (
        <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
      ) : (
        <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
      )}
      <span>{result.message}</span>
    </p>
  );
}

function SectionHeading({
  icon: Icon,
  title,
  description,
}: {
  icon: typeof User;
  title: string;
  description: string;
}) {
  return (
    <div className="flex items-start gap-3 border-b border-[#ECEAF3] pb-5">
      <span
        className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-[#EDE5F6] text-[#4E2A84]"
        aria-hidden="true"
      >
        <Icon className="h-5 w-5" strokeWidth={1.9} />
      </span>
      <div className="min-w-0">
        <h2 className="text-[18px] font-semibold tracking-[-0.015em] text-[#14121A]">
          {title}
        </h2>
        <p className="mt-0.5 text-sm text-[#6B6779]">{description}</p>
      </div>
    </div>
  );
}

function PasswordInput({
  id,
  name,
  label,
  autoComplete,
  describedBy,
}: {
  id: string;
  name: string;
  label: string;
  autoComplete: "current-password" | "new-password";
  describedBy?: string;
}) {
  const [visible, setVisible] = useState(false);
  return (
    <div className="space-y-1.5">
      <label htmlFor={id} className="block text-sm font-semibold text-[#14121A]">
        {label}
      </label>
      <div className="relative">
        <input
          id={id}
          name={name}
          type={visible ? "text" : "password"}
          autoComplete={autoComplete}
          required
          minLength={autoComplete === "new-password" ? 8 : undefined}
          aria-describedby={describedBy}
          className={`${inputClass} pr-11`}
        />
        <button
          type="button"
          onClick={() => setVisible((prev) => !prev)}
          aria-label={`${visible ? "Hide" : "Show"} ${label.toLowerCase()}`}
          aria-pressed={visible}
          className="absolute top-0 right-0 flex h-full w-11 cursor-pointer items-center justify-center rounded-r-xl text-[#6B6779] transition-colors hover:text-[#14121A] focus-visible:outline-2 focus-visible:outline-offset-[-2px] focus-visible:outline-[#4E2A84]"
        >
          {visible ? (
            <EyeOff className="h-4 w-4" aria-hidden="true" />
          ) : (
            <Eye className="h-4 w-4" aria-hidden="true" />
          )}
        </button>
      </div>
    </div>
  );
}

export function MyAccountWorkspace({
  profile,
  editableProfile,
  canEditPersonal,
  canSetMatric,
  canUnblock,
  categories,
  initialInterests,
  blockedUsers,
  signOutSlot,
}: AccountWorkspaceProps) {
  const router = useRouter();
  const [activeSection, setActiveSection] = useState<AccountSectionId>("profile");

  // Sync section with URL hash on initial load (e.g. /account#security)
  useEffect(() => {
    const hash = window.location.hash.replace("#", "") as AccountSectionId;
    if (NAV_ITEMS.some((item) => item.id === hash)) {
      setActiveSection(hash);
    }
  }, []);

  function selectSection(id: AccountSectionId) {
    setActiveSection(id);
    if (typeof window !== "undefined") {
      window.history.replaceState(null, "", `#${id}`);
    }
  }

  // --- Avatar state ---
  const avatarPickerRef = useRef<HTMLInputElement>(null);
  const avatarTriggerRef = useRef<HTMLButtonElement>(null);
  const avatarMenuRef = useRef<HTMLDivElement>(null);
  const avatarBusyRef = useRef(false);
  const [avatarPending, setAvatarPending] = useState(false);
  const [avatarMenuOpen, setAvatarMenuOpen] = useState(false);
  const [avatarDraft, setAvatarDraft] = useState<{
    url: string;
    mime: string;
    saved: boolean;
  } | null>(null);
  const [confirmRemoveAvatar, setConfirmRemoveAvatar] = useState(false);
  const [avatarFeedback, setAvatarFeedback] = useState<ActionResult | null>(null);

  useEffect(() => {
    if (!avatarDraft || avatarDraft.saved) return;
    return () => URL.revokeObjectURL(avatarDraft.url);
  }, [avatarDraft]);

  useEffect(() => {
    if (!avatarMenuOpen) return;
    const onPointerDown = (event: MouseEvent) => {
      if (
        avatarMenuRef.current &&
        !avatarMenuRef.current.contains(event.target as Node)
      ) {
        setAvatarMenuOpen(false);
      }
    };
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        setAvatarMenuOpen(false);
        avatarTriggerRef.current?.focus();
      }
    };
    document.addEventListener("mousedown", onPointerDown);
    window.addEventListener("keydown", onKeyDown);
    return () => {
      document.removeEventListener("mousedown", onPointerDown);
      window.removeEventListener("keydown", onKeyDown);
    };
  }, [avatarMenuOpen]);

  function handleAvatarPick(event: ChangeEvent<HTMLInputElement>) {
    const file = event.target.files?.[0];
    event.target.value = "";
    if (!file) return;
    if (
      !MEMBER_AVATAR_MIME_TYPES.includes(file.type) ||
      file.size === 0 ||
      file.size > MAX_AVATAR_SOURCE_BYTES
    ) {
      setAvatarFeedback({
        ok: false,
        message: "Choose a JPG, PNG or WebP image up to 5 MB.",
      });
      return;
    }
    setConfirmRemoveAvatar(false);
    setAvatarFeedback(null);
    setAvatarDraft({
      url: URL.createObjectURL(file),
      mime: file.type,
      saved: false,
    });
  }

  async function submitAvatar(file?: File) {
    if (avatarBusyRef.current) return;
    avatarBusyRef.current = true;
    setAvatarPending(true);
    setAvatarFeedback(null);
    setConfirmRemoveAvatar(false);
    const form = new FormData();
    if (file) form.set("photo", file);
    else form.set("remove", "true");
    try {
      const result = await saveMemberAvatar(form);
      setAvatarFeedback(result);
      if (result.ok) router.refresh();
    } catch {
      setAvatarFeedback({
        ok: false,
        message: "Could not confirm the photo change. Try again.",
      });
    } finally {
      avatarBusyRef.current = false;
      setAvatarPending(false);
    }
  }

  // --- Personal Profile state ---
  const [displayName, setDisplayName] = useState(editableProfile?.displayName ?? "");
  const [faculty, setFaculty] = useState(editableProfile?.faculty ?? "");
  const [bio, setBio] = useState(editableProfile?.bio ?? "");
  const [phone, setPhone] = useState(editableProfile?.phone ?? "");
  const [profileBusy, setProfileBusy] = useState(false);
  const [profileFeedback, setProfileFeedback] = useState<ActionResult | null>(null);

  const isProfileDirty = editableProfile
    ? displayName !== editableProfile.displayName ||
      faculty !== editableProfile.faculty ||
      bio !== editableProfile.bio ||
      phone !== editableProfile.phone
    : false;

  function resetProfileForm() {
    if (!editableProfile) return;
    setDisplayName(editableProfile.displayName);
    setFaculty(editableProfile.faculty);
    setBio(editableProfile.bio);
    setPhone(editableProfile.phone);
    setProfileFeedback(null);
  }

  async function handleSaveProfile(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!editableProfile || profileBusy) return;
    setProfileBusy(true);
    setProfileFeedback(null);
    try {
      const result = await updateAccountProfileAction({
        displayName,
        bio,
        faculty,
        phone,
      });
      setProfileFeedback({ ok: result.ok, message: result.message });
      if (result.ok) router.refresh();
    } catch {
      setProfileFeedback({
        ok: false,
        message: "Could not confirm the change. Refresh and try again.",
      });
    } finally {
      setProfileBusy(false);
    }
  }

  // --- Matric Number state ---
  const [matricInput, setMatricInput] = useState("");
  const [matricBusy, setMatricBusy] = useState(false);
  const [matricFeedback, setMatricFeedback] = useState<ActionResult | null>(null);

  async function handleSaveMatric(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (matricBusy) return;
    setMatricBusy(true);
    setMatricFeedback(null);
    try {
      const result = await completeMatricNumberAction(matricInput);
      setMatricFeedback({ ok: result.ok, message: result.message });
      if (result.ok) {
        setMatricInput("");
        router.refresh();
      }
    } catch {
      setMatricFeedback({
        ok: false,
        message: "Could not save your matric number. Try again.",
      });
    } finally {
      setMatricBusy(false);
    }
  }

  // --- Security / Password state ---
  const passwordFormRef = useRef<HTMLFormElement>(null);
  const [passwordResult, passwordAction, passwordPending] = useActionState<
    ActionResult | null,
    FormData
  >(async (_previous, form) => {
    try {
      const res = await changeMemberPassword(form);
      if (res.ok) passwordFormRef.current?.reset();
      return res;
    } catch {
      return { ok: false, message: "Could not change your password. Try again." };
    }
  }, null);

  // --- Interests state ---
  const [selectedInterests, setSelectedInterests] = useState(
    () => new Set(initialInterests)
  );
  const [interestsResult, interestsAction, interestsPending] = useActionState<
    ActionResult | null,
    FormData
  >(async (_previous, form) => {
    try {
      const res = await saveMemberInterests(form.getAll("category").map(String));
      if (res.ok) router.refresh();
      return res;
    } catch {
      return { ok: false, message: "Could not save your interests. Try again." };
    }
  }, null);

  // --- Blocked Members state ---
  const [unblockTarget, setUnblockTarget] = useState<BlockedMemberItem | null>(null);
  const [unblockBusy, setUnblockBusy] = useState(false);
  const [unblockDialogError, setUnblockDialogError] = useState<string | null>(null);
  const [blockFeedback, setBlockFeedback] = useState<ActionResult | null>(null);

  async function confirmUnblock() {
    if (!unblockTarget || unblockBusy) return;
    setUnblockBusy(true);
    setUnblockDialogError(null);
    setBlockFeedback(null);
    try {
      const result = await toggleMemberBlockAction({
        targetUserId: unblockTarget.id,
        block: false,
      });
      if (!result.ok) {
        setUnblockDialogError(result.message);
        return;
      }
      setBlockFeedback({ ok: true, message: result.message });
      setUnblockTarget(null);
      router.refresh();
    } catch {
      setUnblockDialogError("Could not unblock this member. Try again.");
    } finally {
      setUnblockBusy(false);
    }
  }

  const roleLabel = profile.isStudent
    ? "UMS Student"
    : profile.isStaff
      ? "UMS Staff"
      : profile.role;

  const statusTone =
    profile.status === "active"
      ? "bg-[#ECFDF3] text-[#027A48] border-[#B8E3E4]"
      : "bg-[#FEF3E6] text-[#B54708] border-[#F6D5B0]";

  return (
    <div className="grid grid-cols-1 gap-6 lg:grid-cols-[260px_minmax(0,1fr)] lg:items-start">
      {/* Identity Sidebar (stacked card on mobile, sticky rail on desktop) */}
      <aside className="rounded-[20px] border border-[#E2E0EB] bg-white p-3.5 shadow-[0_1px_4px_rgba(20,18,26,0.03)] lg:sticky lg:top-24">
        <div className="flex items-center gap-3 border-b border-[#ECEAF3] pb-3.5">
          <MemberAvatar
            name={profile.displayName}
            src={profile.avatarUrl}
            className="size-11 text-sm"
          />
          <div className="min-w-0 flex-1">
            <p className="truncate text-sm font-bold text-[#14121A]">
              {profile.displayName}
            </p>
            <p className="truncate text-[11.5px] text-[#6B6779]">
              {profile.email}
            </p>
            <div className="mt-1.5 flex flex-wrap gap-1">
              <span
                className={`inline-flex items-center rounded-full px-2 py-0.5 text-[10.5px] font-semibold ${
                  profile.isStudent
                    ? "bg-[#EDE5F6] text-[#4E2A84]"
                    : "bg-[#E4F0FC] text-[#14538A]"
                }`}
              >
                {roleLabel}
              </span>
              <span
                className={`inline-flex items-center rounded-full border px-2 py-0.5 text-[10.5px] font-semibold capitalize ${statusTone}`}
              >
                {profile.status}
              </span>
            </div>
          </div>
        </div>

        <nav aria-label="Account sections" className="mt-3">
          <ul className="space-y-1">
            {NAV_ITEMS.map((item) => {
              const Icon = item.icon;
              const active = activeSection === item.id;
              const blockedCount =
                item.id === "blocked" && blockedUsers && blockedUsers.length > 0
                  ? blockedUsers.length
                  : null;
              return (
                <li key={item.id}>
                  <button
                    type="button"
                    onClick={() => selectSection(item.id)}
                    aria-current={active ? "page" : undefined}
                    className={`flex min-h-10 w-full cursor-pointer items-center justify-between gap-2.5 rounded-xl px-3.5 py-2 text-left text-sm font-semibold transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#4E2A84] ${
                      active
                        ? "bg-[#4E2A84] text-white shadow-[0_2px_8px_rgba(78,42,132,0.22)]"
                        : "text-[#4A4656] hover:bg-[#F7F7F9] hover:text-[#14121A]"
                    }`}
                  >
                    <span className="flex min-w-0 items-center gap-2.5">
                      <Icon
                        className={`h-4 w-4 shrink-0 ${
                          active ? "text-white" : "text-[#6B6779]"
                        }`}
                        strokeWidth={1.9}
                        aria-hidden="true"
                      />
                      <span className="truncate">{item.label}</span>
                    </span>
                    {blockedCount !== null ? (
                      <span
                        className={`inline-flex h-5 min-w-5 items-center justify-center rounded-full px-1.5 text-[11px] font-bold ${
                          active
                            ? "bg-white/20 text-white"
                            : "bg-[#F0EEF3] text-[#4A4656]"
                        }`}
                      >
                        {blockedCount}
                      </span>
                    ) : null}
                  </button>
                </li>
              );
            })}
          </ul>
        </nav>

        {signOutSlot ? (
          <div className="mt-3 border-t border-[#ECEAF3] pt-3">
            {signOutSlot}
          </div>
        ) : null}
      </aside>

      {/* Active content panel */}
      <div className="min-w-0">
        {activeSection === "profile" ? (
          <section
            aria-labelledby="account-profile-heading"
            className="rounded-[20px] border border-[#E2E0EB] bg-white p-6 shadow-[0_1px_4px_rgba(20,18,26,0.03)] sm:p-7"
          >
            <div id="account-profile-heading">
              <SectionHeading
                icon={User}
                title="Personal Profile"
                description="Update your public display name, photo, and campus details."
              />
            </div>

            <div className="mt-5 space-y-6">
              {/* Pattern A — Horizontal Profile Photo Strip with Pencil Badge & Single Edit Menu */}
              <div className="border-b border-[#ECEAF3] pb-6">
                <div className="flex flex-wrap items-center justify-between gap-4">
                  <div className="flex items-center gap-4 min-w-0">
                    <div className="relative shrink-0">
                      <button
                        type="button"
                        disabled={!canEditPersonal || avatarPending}
                        onClick={() => {
                          if (!canEditPersonal) return;
                          if (profile.avatarUrl) {
                            setAvatarMenuOpen((prev) => !prev);
                          } else {
                            avatarPickerRef.current?.click();
                          }
                        }}
                        aria-label={
                          profile.avatarUrl
                            ? "Open profile photo options"
                            : "Upload profile photo"
                        }
                        className="group relative block cursor-pointer rounded-full focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#4E2A84] disabled:cursor-default"
                      >
                        <MemberAvatar
                          name={profile.displayName}
                          src={profile.avatarUrl}
                          className="size-[72px] text-xl ring-4 ring-[#F7F7F9] transition-opacity group-hover:opacity-90"
                        />
                        {canEditPersonal ? (
                          <span
                            aria-hidden="true"
                            className="absolute -right-0.5 -bottom-0.5 flex h-7 w-7 items-center justify-center rounded-full bg-[#4E2A84] text-white ring-2 ring-white shadow-xs transition-transform duration-150 group-hover:scale-105 motion-reduce:transition-none"
                          >
                            <Pencil className="h-3.5 w-3.5" strokeWidth={2.2} />
                          </span>
                        ) : null}
                      </button>
                    </div>

                    <div className="min-w-0">
                      <p className="text-sm font-semibold text-[#14121A]">
                        Profile Photo
                      </p>
                      <p className="mt-0.5 text-xs text-[#6B6779]">
                        {canEditPersonal
                          ? "JPG, PNG or WebP up to 5 MB."
                          : "Verify your active account to change your photo."}
                      </p>
                      {avatarPending ? (
                        <p role="status" className="mt-1 text-xs font-semibold text-[#4E2A84]">
                          Saving photo…
                        </p>
                      ) : null}
                    </div>
                  </div>

                  {canEditPersonal ? (
                    <div className="relative" ref={avatarMenuRef}>
                      <input
                        ref={avatarPickerRef}
                        type="file"
                        accept={MEMBER_AVATAR_MIME_TYPES.join(",")}
                        onChange={handleAvatarPick}
                        className="hidden"
                      />

                      {profile.avatarUrl ? (
                        <>
                          <button
                            ref={avatarTriggerRef}
                            type="button"
                            disabled={avatarPending}
                            aria-haspopup="menu"
                            aria-expanded={avatarMenuOpen}
                            onClick={() => setAvatarMenuOpen((prev) => !prev)}
                            className="inline-flex min-h-9 cursor-pointer items-center gap-1.5 rounded-xl border border-[#E2E0EB] bg-white px-3.5 py-2 text-xs font-semibold text-[#14121A] transition-colors hover:border-[#4E2A84]/40 hover:bg-[#FAF7FE] hover:text-[#4E2A84] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#4E2A84] disabled:opacity-50"
                          >
                            <span>Edit Photo</span>
                            <ChevronDown
                              className={`h-3.5 w-3.5 text-[#6B6779] transition-transform duration-150 motion-reduce:transition-none ${
                                avatarMenuOpen ? "rotate-180" : ""
                              }`}
                              aria-hidden="true"
                            />
                          </button>

                          {avatarMenuOpen ? (
                            <div
                              role="menu"
                              className="absolute right-0 z-20 mt-2 w-48 origin-top-right rounded-2xl border border-[#E2E0EB] bg-white p-1.5 shadow-[0_12px_32px_rgba(20,18,26,0.12)]"
                            >
                              <button
                                type="button"
                                role="menuitem"
                                onClick={() => {
                                  setAvatarMenuOpen(false);
                                  avatarPickerRef.current?.click();
                                }}
                                className="flex w-full cursor-pointer items-center gap-2.5 rounded-xl px-3 py-2 text-left text-xs font-semibold text-[#14121A] transition-colors hover:bg-[#F7F7F9]"
                              >
                                <Upload className="h-3.5 w-3.5 text-[#4E2A84]" aria-hidden="true" />
                                <span>Replace Photo</span>
                              </button>
                              <button
                                type="button"
                                role="menuitem"
                                onClick={() => {
                                  setAvatarMenuOpen(false);
                                  setAvatarDraft({
                                    url: profile.avatarUrl!,
                                    mime: "image/webp",
                                    saved: true,
                                  });
                                }}
                                className="flex w-full cursor-pointer items-center gap-2.5 rounded-xl px-3 py-2 text-left text-xs font-semibold text-[#14121A] transition-colors hover:bg-[#F7F7F9]"
                              >
                                <SlidersHorizontal className="h-3.5 w-3.5 text-[#4E2A84]" aria-hidden="true" />
                                <span>Edit</span>
                              </button>
                              <div className="my-1 border-t border-[#ECEAF3]" />
                              <button
                                type="button"
                                role="menuitem"
                                onClick={() => {
                                  setAvatarMenuOpen(false);
                                  setConfirmRemoveAvatar(true);
                                }}
                                className="flex w-full cursor-pointer items-center gap-2.5 rounded-xl px-3 py-2 text-left text-xs font-semibold text-[#B42318] transition-colors hover:bg-[#FEF2F2]"
                              >
                                <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
                                <span>Remove Photo</span>
                              </button>
                            </div>
                          ) : null}
                        </>
                      ) : (
                        <button
                          ref={avatarTriggerRef}
                          type="button"
                          disabled={avatarPending}
                          onClick={() => avatarPickerRef.current?.click()}
                          className="bu-press inline-flex min-h-9 cursor-pointer items-center gap-1.5 rounded-xl bg-[#EDE5F6] px-4 py-2 text-xs font-semibold text-[#4E2A84] transition-colors hover:bg-[#4E2A84] hover:text-white focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#4E2A84] disabled:opacity-50"
                        >
                          <Upload className="h-3.5 w-3.5" aria-hidden="true" />
                          <span>Upload Photo</span>
                        </button>
                      )}

                      <StorefrontImageAdjustDialog
                        open={Boolean(avatarDraft)}
                        kind="avatar"
                        sourceUrl={avatarDraft?.url ?? null}
                        sourceMimeType={avatarDraft?.mime ?? "image/webp"}
                        isReAdjustingSaved={avatarDraft?.saved}
                        onCancel={() => {
                          setAvatarDraft(null);
                          avatarTriggerRef.current?.focus();
                        }}
                        onApply={({ file, previewUrl }) => {
                          URL.revokeObjectURL(previewUrl);
                          setAvatarDraft(null);
                          void submitAvatar(file);
                        }}
                      />
                    </div>
                  ) : null}
                </div>

                {confirmRemoveAvatar ? (
                  <div className="mt-4 flex flex-wrap items-center justify-between gap-3 rounded-xl border border-[#F9C6C2] bg-[#FEF2F2] px-4 py-3">
                    <p className="text-xs font-semibold text-[#B42318]">
                      Remove your profile photo? Your initials will be shown instead.
                    </p>
                    <div className="flex items-center gap-2">
                      <button
                        type="button"
                        disabled={avatarPending}
                        onClick={() => setConfirmRemoveAvatar(false)}
                        className="cursor-pointer rounded-lg border border-[#E2E0EB] bg-white px-3 py-1.5 text-xs font-semibold text-[#4A4656] hover:bg-[#F7F7F9]"
                      >
                        Cancel
                      </button>
                      <button
                        type="button"
                        disabled={avatarPending}
                        onClick={() => void submitAvatar()}
                        className="cursor-pointer rounded-lg bg-[#B42318] px-3 py-1.5 text-xs font-semibold text-white hover:bg-[#912018] disabled:opacity-50"
                      >
                        Remove Photo
                      </button>
                    </div>
                  </div>
                ) : null}

                {avatarFeedback ? (
                  <div className="mt-3">
                    <StatusBanner result={avatarFeedback} />
                  </div>
                ) : null}
              </div>

              {/* Profile form */}
              <div className="min-w-0">
                {editableProfile ? (
                  <form id="student-profile" onSubmit={handleSaveProfile} className="space-y-4">
                    <StatusBanner result={profileFeedback} />

                    <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                      <div className="space-y-1.5">
                        <label
                          htmlFor="profile-display-name"
                          className="block text-sm font-semibold text-[#14121A]"
                        >
                          Display Name <span className="text-[#B42318]">*</span>
                        </label>
                        <input
                          id="profile-display-name"
                          name="displayName"
                          required
                          minLength={2}
                          maxLength={60}
                          value={displayName}
                          onChange={(e) => setDisplayName(e.target.value)}
                          placeholder="Your campus display name"
                          className={inputClass}
                        />
                        <p className="text-[11.5px] text-[#6B6779]">
                          2–60 characters shown on your profile and messages.
                        </p>
                      </div>

                      <div className="space-y-1.5">
                        <label
                          htmlFor="profile-faculty"
                          className="block text-sm font-semibold text-[#14121A]"
                        >
                          Faculty / School (UMSKAL)
                        </label>
                        <input
                          id="profile-faculty"
                          name="faculty"
                          maxLength={120}
                          value={faculty}
                          onChange={(e) => setFaculty(e.target.value)}
                          placeholder="e.g. FCI, Labuan Faculty of International Finance"
                          className={inputClass}
                        />
                      </div>
                    </div>

                    <div className="space-y-1.5">
                      <div className="flex items-center justify-between gap-2">
                        <label
                          htmlFor="profile-bio"
                          className="block text-sm font-semibold text-[#14121A]"
                        >
                          Bio
                        </label>
                        <span className="text-[11.5px] tabular-nums text-[#6B6779]">
                          {bio.length}/400
                        </span>
                      </div>
                      <textarea
                        id="profile-bio"
                        name="bio"
                        rows={3}
                        maxLength={400}
                        value={bio}
                        onChange={(e) => setBio(e.target.value)}
                        placeholder="Share a short campus bio (optional)"
                        className={`${inputClass} resize-y`}
                      />
                    </div>

                    <div className="space-y-1.5 sm:max-w-sm">
                      <label
                        htmlFor="profile-phone"
                        className="block text-sm font-semibold text-[#14121A]"
                      >
                        Phone / WhatsApp <span className="font-normal text-[#6B6779]">(optional)</span>
                      </label>
                      <input
                        id="profile-phone"
                        name="phone"
                        maxLength={30}
                        value={phone}
                        onChange={(e) => setPhone(e.target.value)}
                        placeholder="e.g. +60 12-345 6789"
                        className={inputClass}
                      />
                    </div>

                    <div className="flex flex-wrap items-center justify-end gap-2.5 border-t border-[#ECEAF3] pt-4">
                      {isProfileDirty ? (
                        <button
                          type="button"
                          disabled={profileBusy}
                          onClick={resetProfileForm}
                          className={secondaryBtnClass}
                        >
                          Discard
                        </button>
                      ) : null}
                      <button
                        type="submit"
                        disabled={profileBusy}
                        className={primaryBtnClass}
                      >
                        {profileBusy ? "Saving…" : "Save Changes"}
                      </button>
                    </div>
                  </form>
                ) : (
                  <div
                    role="alert"
                    className="rounded-xl border border-[#F9C6C2] bg-[#FEF2F2] p-4 text-sm text-[#B42318]"
                  >
                    <p className="font-semibold">Profile settings are currently unavailable.</p>
                    <button
                      type="button"
                      onClick={() => router.refresh()}
                      className="mt-2 cursor-pointer text-xs font-semibold underline"
                    >
                      Retry
                    </button>
                  </div>
                )}
              </div>
            </div>
          </section>
        ) : null}

        {activeSection === "identity" ? (
          <section
            aria-labelledby="account-identity-heading"
            className="rounded-[20px] border border-[#E2E0EB] bg-white p-6 shadow-[0_1px_4px_rgba(20,18,26,0.03)] sm:p-7"
          >
            <div id="account-identity-heading">
              <SectionHeading
                icon={GraduationCap}
                title="University Identity"
                description="Verified Universiti Malaysia Sabah credentials managed by Buy-U."
              />
            </div>

            <div className="mt-5 flex items-center gap-2 rounded-xl border border-[#E2E0EB] bg-[#F7F7F9] px-3.5 py-2.5 text-xs text-[#4A4656]">
              <Lock className="h-3.5 w-3.5 shrink-0 text-[#4E2A84]" aria-hidden="true" />
              <span>
                Fields below are read-only and assigned from your verified UMS email domain.
              </span>
            </div>

            <dl className="mt-5 grid grid-cols-1 gap-3.5 sm:grid-cols-2">
              <div className="rounded-2xl border border-[#ECEAF3] bg-[#F7F7F9]/60 p-4">
                <dt className="flex items-center gap-1.5 text-xs font-medium text-[#6B6779]">
                  <Mail className="h-3.5 w-3.5" aria-hidden="true" />
                  <span>University Email</span>
                </dt>
                <dd className="mt-1.5 break-all font-mono text-sm font-semibold text-[#14121A]">
                  {profile.email}
                </dd>
                {profile.isEmailVerified ? (
                  <span className="mt-2 inline-flex items-center gap-1 rounded-full border border-[#B8E3E4] bg-[#DDF5F2] px-2.5 py-0.5 text-[11px] font-semibold text-[#008386]">
                    <UserCheck className="h-3 w-3" aria-hidden="true" />
                    Email Verified
                  </span>
                ) : null}
              </div>

              <div className="rounded-2xl border border-[#ECEAF3] bg-[#F7F7F9]/60 p-4">
                <dt className="text-xs font-medium text-[#6B6779]">Registered Full Name</dt>
                <dd className="mt-1.5 text-sm font-semibold text-[#14121A]">
                  {profile.fullName || profile.displayName}
                </dd>
                <p className="mt-1 text-[11.5px] text-[#6B6779]">
                  Member since {profile.memberSince}
                </p>
              </div>

              <div className="rounded-2xl border border-[#ECEAF3] bg-[#F7F7F9]/60 p-4">
                <dt className="text-xs font-medium text-[#6B6779]">University Role</dt>
                <dd className="mt-1.5 flex items-center gap-2">
                  <span
                    className={`inline-flex items-center rounded-full px-2.5 py-0.5 text-xs font-semibold ${
                      profile.isStudent
                        ? "bg-[#EDE5F6] text-[#4E2A84]"
                        : "bg-[#E4F0FC] text-[#14538A]"
                    }`}
                  >
                    {roleLabel}
                  </span>
                </dd>
                <p className="mt-1.5 text-[11.5px] text-[#6B6779]">
                  {profile.isStudent
                    ? "Eligible to buy, post Free Items, and open a student storefront."
                    : profile.isStaff
                      ? "Eligible to browse, buy, contact sellers, and request campus services. Selling is reserved for UMS students."
                      : "Campus member access."}
                </p>
              </div>

              <div className="rounded-2xl border border-[#ECEAF3] bg-[#F7F7F9]/60 p-4">
                <dt className="text-xs font-medium text-[#6B6779]">Account Status</dt>
                <dd className="mt-1.5">
                  <span
                    className={`inline-flex items-center gap-1.5 rounded-full border px-2.5 py-0.5 text-xs font-semibold capitalize ${statusTone}`}
                  >
                    <ShieldCheck className="h-3.5 w-3.5" aria-hidden="true" />
                    {profile.status}
                  </span>
                </dd>
                {profile.isStudent && profile.matricNumber ? (
                  <p className="mt-2 text-xs text-[#4A4656]">
                    Matric Number:{" "}
                    <span className="font-mono font-semibold text-[#14121A]">
                      {profile.matricNumber}
                    </span>{" "}
                    <span className="text-[#6B6779]">(locked)</span>
                  </p>
                ) : null}
                {profile.isStudent && profile.faculty ? (
                  <p className="mt-2 text-xs text-[#4A4656]">
                    Faculty: <span className="font-semibold text-[#14121A]">{studentFacultyLabel(profile.faculty)}</span>
                  </p>
                ) : null}
              </div>
            </dl>

            {/* Student one-time Matric Number entry */}
            {profile.isStudent && canSetMatric ? (
              <div className="mt-6 rounded-2xl border border-[#4E2A84]/25 bg-[#FAF8FD] p-5">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div>
                    <h3 className="text-sm font-semibold text-[#14121A]">
                      Add Your Matric Number
                    </h3>
                    <p className="mt-0.5 text-xs text-[#4A4656]">
                      One-time entry. Your display name and matric number appear on your Free Items posts for signed-in members.
                    </p>
                  </div>
                  <span className="rounded-full bg-[#EDE5F6] px-2.5 py-0.5 text-[11px] font-semibold text-[#4E2A84]">
                    Editable once
                  </span>
                </div>

                <form onSubmit={handleSaveMatric} className="mt-4 space-y-3">
                  <StatusBanner result={matricFeedback} />
                  <div className="flex flex-col gap-2.5 sm:flex-row sm:items-end">
                    <div className="flex-1 space-y-1.5">
                      <label
                        htmlFor="account-matric"
                        className="block text-xs font-semibold text-[#14121A]"
                      >
                        UMS Matric Number
                      </label>
                      <input
                        id="account-matric"
                        name="matric"
                        required
                        minLength={4}
                        maxLength={20}
                        autoComplete="off"
                        value={matricInput}
                        onChange={(e) => setMatricInput(e.target.value.toUpperCase())}
                        placeholder="e.g. BI23110001"
                        className={`${inputClass} font-mono uppercase`}
                      />
                    </div>
                    <button
                      type="submit"
                      disabled={matricBusy}
                      className={primaryBtnClass}
                    >
                      {matricBusy ? "Saving…" : "Save Matric Number"}
                    </button>
                  </div>
                </form>
              </div>
            ) : null}
          </section>
        ) : null}

        {activeSection === "security" ? (
          <section
            aria-labelledby="account-security-heading"
            className="rounded-[20px] border border-[#E2E0EB] bg-white p-6 shadow-[0_1px_4px_rgba(20,18,26,0.03)] sm:p-7"
          >
            <div id="account-security-heading">
              <SectionHeading
                icon={Lock}
                title="Security"
                description="Update your password. Your current password is verified before any change is applied."
              />
            </div>

            {canEditPersonal ? (
              <form
                ref={passwordFormRef}
                action={passwordAction}
                className="mt-6 max-w-lg space-y-4"
              >
                <StatusBanner result={passwordResult} />

                <PasswordInput
                  id="currentPassword"
                  name="currentPassword"
                  label="Current Password"
                  autoComplete="current-password"
                />

                <PasswordInput
                  id="newPassword"
                  name="newPassword"
                  label="New Password"
                  autoComplete="new-password"
                  describedBy="password-requirements"
                />

                <ul
                  id="password-requirements"
                  className="space-y-1 rounded-xl border border-[#ECEAF3] bg-[#F7F7F9] px-3.5 py-2.5 text-xs text-[#4A4656]"
                >
                  <li>• At least 8 characters long</li>
                  <li>• Must be different from your current password</li>
                </ul>

                <PasswordInput
                  id="confirmPassword"
                  name="confirmPassword"
                  label="Confirm New Password"
                  autoComplete="new-password"
                />

                <div className="flex flex-wrap items-center justify-between gap-3 border-t border-[#ECEAF3] pt-4">
                  <Link
                    href="/forgot-password"
                    className="text-xs font-semibold text-[#4E2A84] hover:text-[#381C63] hover:underline"
                  >
                    Forgot current password? Reset via email
                  </Link>
                  <button
                    type="submit"
                    disabled={passwordPending}
                    className={primaryBtnClass}
                  >
                    {passwordPending ? "Updating…" : "Update Password"}
                  </button>
                </div>
              </form>
            ) : (
              <p className="mt-5 rounded-xl border border-[#ECEAF3] bg-[#F7F7F9] p-4 text-sm text-[#4A4656]">
                Password updates are available once your account is active and email-verified.{" "}
                <Link
                  href="/forgot-password"
                  className="font-semibold text-[#4E2A84] underline"
                >
                  Use password recovery
                </Link>
                .
              </p>
            )}
          </section>
        ) : null}

        {activeSection === "interests" ? (
          <section
            aria-labelledby="account-interests-heading"
            className="rounded-[20px] border border-[#E2E0EB] bg-white p-6 shadow-[0_1px_4px_rgba(20,18,26,0.03)] sm:p-7"
          >
            <div id="account-interests-heading">
              <SectionHeading
                icon={Heart}
                title="My Interests"
                description="Choose optional marketplace categories to help tailor what you see on Buy-U."
              />
            </div>

            <p className="mt-4 rounded-xl border border-[#ECEAF3] bg-[#F7F7F9] px-3.5 py-2.5 text-xs leading-relaxed text-[#4A4656]">
              Your selected interests, favourites, and recent views help personalise recommendations across Buy-U. Interests are optional and kept private.
            </p>

            {!canEditPersonal ? (
              <p className="mt-5 rounded-xl border border-[#ECEAF3] bg-[#F7F7F9] p-4 text-sm text-[#4A4656]">
                Verify your active account to save personalised interests.
              </p>
            ) : categories === null ? (
              <div
                role="alert"
                className="mt-5 rounded-xl border border-[#F9C6C2] bg-[#FEF2F2] p-4 text-sm text-[#B42318]"
              >
                <p className="font-semibold">Could not load marketplace categories right now.</p>
                <button
                  type="button"
                  onClick={() => router.refresh()}
                  className="mt-2 cursor-pointer text-xs font-semibold underline"
                >
                  Retry
                </button>
              </div>
            ) : categories.length === 0 ? (
              <p className="mt-5 rounded-xl border border-[#ECEAF3] bg-[#F7F7F9] p-5 text-sm text-[#6B6779]">
                No marketplace categories are available right now.
              </p>
            ) : (
              <form action={interestsAction} className="mt-5 space-y-5">
                <StatusBanner result={interestsResult} />

                <fieldset
                  className="grid grid-cols-1 gap-2.5 sm:grid-cols-2 lg:grid-cols-3"
                  disabled={interestsPending}
                >
                  <legend className="sr-only">Marketplace categories</legend>
                  {categories.map((category) => {
                    const checked = selectedInterests.has(category.id);
                    return (
                      <label
                        key={category.id}
                        className={`flex min-h-12 cursor-pointer items-center gap-3 rounded-2xl border px-3.5 py-2.5 text-sm font-medium transition-colors has-focus-visible:ring-2 has-focus-visible:ring-[#4E2A84] ${
                          checked
                            ? "border-[#4E2A84] bg-[#F5EFFB] text-[#381C63]"
                            : "border-[#E2E0EB] bg-white text-[#14121A] hover:border-[#CFCBD9] hover:bg-[#F7F7F9]"
                        }`}
                      >
                        <input
                          type="checkbox"
                          name="category"
                          value={category.id}
                          checked={checked}
                          onChange={(event) => {
                            const isChecked = event.target.checked;
                            setSelectedInterests((previous) => {
                              const next = new Set(previous);
                              if (isChecked) next.add(category.id);
                              else next.delete(category.id);
                              return next;
                            });
                          }}
                          className="sr-only"
                        />
                        <span
                          aria-hidden="true"
                          className={`flex h-5 w-5 shrink-0 items-center justify-center rounded-full border transition-colors ${
                            checked
                              ? "border-[#4E2A84] bg-[#4E2A84] text-white"
                              : "border-[#CFCBD9] bg-white"
                          }`}
                        >
                          {checked ? <Check className="h-3 w-3" strokeWidth={2.6} /> : null}
                        </span>
                        <span className="min-w-0 leading-snug">{category.name}</span>
                      </label>
                    );
                  })}
                </fieldset>

                <div className="flex flex-wrap items-center justify-between gap-3 border-t border-[#ECEAF3] pt-4">
                  <span className="text-xs font-medium text-[#6B6779]">
                    {selectedInterests.size === 0
                      ? "No categories selected (optional)"
                      : `${selectedInterests.size} ${selectedInterests.size === 1 ? "category" : "categories"} selected`}
                  </span>
                  <button
                    type="submit"
                    disabled={interestsPending}
                    className={primaryBtnClass}
                  >
                    {interestsPending ? "Saving…" : "Save Changes"}
                  </button>
                </div>
              </form>
            )}
          </section>
        ) : null}

        {activeSection === "blocked" ? (
          <section
            aria-labelledby="account-blocked-heading"
            className="rounded-[20px] border border-[#E2E0EB] bg-white p-6 shadow-[0_1px_4px_rgba(20,18,26,0.03)] sm:p-7"
          >
            <div id="account-blocked-heading">
              <SectionHeading
                icon={Ban}
                title="Blocked Members"
                description="Manage members you have blocked on Buy-U."
              />
            </div>

            <p className="mt-4 rounded-xl border border-[#ECEAF3] bg-[#F7F7F9] px-3.5 py-2.5 text-xs leading-relaxed text-[#4A4656]">
              Your block list is private. Blocking restricts ordinary messaging, offers, and new transactions between affected members. It does not cancel existing orders, and necessary communication for eligible existing paid orders remains available.
            </p>

            <div className="mt-4">
              <StatusBanner result={blockFeedback} />
            </div>

            {blockedUsers === null ? (
              <div
                role="alert"
                className="mt-4 rounded-xl border border-[#F9C6C2] bg-[#FEF2F2] p-4 text-sm text-[#B42318]"
              >
                <p className="font-semibold">Blocked members are currently unavailable.</p>
                <button
                  type="button"
                  onClick={() => router.refresh()}
                  className="mt-2 cursor-pointer text-xs font-semibold underline"
                >
                  Retry
                </button>
              </div>
            ) : blockedUsers.length === 0 ? (
              <div className="mt-5 flex flex-col items-center justify-center rounded-2xl border border-dashed border-[#DFDCE8] bg-[#F7F7F9]/60 px-6 py-10 text-center">
                <span
                  className="flex h-11 w-11 items-center justify-center rounded-full bg-white text-[#6B6779] shadow-xs"
                  aria-hidden="true"
                >
                  <Ban className="h-5 w-5" />
                </span>
                <p className="mt-3 text-sm font-semibold text-[#14121A]">
                  No blocked members
                </p>
                <p className="mt-1 max-w-sm text-xs text-[#6B6779]">
                  Members you block from a storefront will appear here so you can review or unblock them anytime.
                </p>
              </div>
            ) : (
              <ul className="mt-5 divide-y divide-[#ECEAF3] overflow-hidden rounded-2xl border border-[#E2E0EB]">
                {blockedUsers.map((member) => (
                  <li
                    key={member.id}
                    className="flex items-center justify-between gap-3 bg-white px-4 py-3.5"
                  >
                    <div className="flex min-w-0 items-center gap-3">
                      <MemberAvatar
                        name={member.displayName}
                        src={member.avatarUrl}
                        className="size-10 text-sm"
                      />
                      <span className="truncate text-sm font-semibold text-[#14121A]">
                        {member.displayName}
                      </span>
                    </div>
                    {canUnblock ? (
                      <button
                        type="button"
                        disabled={unblockBusy}
                        onClick={() => {
                          setUnblockDialogError(null);
                          setUnblockTarget(member);
                        }}
                        className="inline-flex min-h-9 shrink-0 cursor-pointer items-center justify-center rounded-xl border border-[#E2E0EB] bg-white px-3.5 text-xs font-semibold text-[#14121A] transition-colors hover:border-[#4E2A84] hover:text-[#4E2A84] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#4E2A84] disabled:opacity-50"
                      >
                        Unblock
                      </button>
                    ) : null}
                  </li>
                ))}
              </ul>
            )}

            <MemberBlockDialog
              open={Boolean(unblockTarget)}
              mode="unblock"
              memberName={unblockTarget?.displayName ?? "this member"}
              busy={unblockBusy}
              error={unblockDialogError}
              onCancel={() => {
                if (!unblockBusy) setUnblockTarget(null);
              }}
              onConfirm={confirmUnblock}
            />
          </section>
        ) : null}
      </div>
    </div>
  );
}
