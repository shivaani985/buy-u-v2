"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import {
  AlertCircle,
  Camera,
  CheckCircle2,
  Clock,
  EyeOff,
  Flag,
  Gift,
  ImagePlus,
  Info,
  MapPin,
  MessageCircle,
  Pencil,
  Plus,
  RefreshCw,
  Search,
  ShieldCheck,
  Trash2,
  X,
} from "lucide-react";
import {
  useEffect,
  useRef,
  useState,
  type ChangeEvent,
  type FormEvent,
} from "react";
import { writeFreePostAction } from "@/app/free-items/actions";
import { startConversationAction } from "@/app/messages/actions";
import { ListingImage } from "@/components/shared/ListingImage";
import { ReportDialog } from "@/components/shared/ReportDialog";
import { useOrderClock } from "@/components/orders/useOrderClock";
import { getSupabaseBrowserClient } from "@/lib/supabase/client";
import { formatMytDateTime } from "@/lib/financials/policy";
import {
  FREE_PHOTO_BYTES,
  FREE_PHOTO_LIMIT,
  FREE_PHOTO_TYPES,
  freeNoticePhotoHref,
  getNoticeboardStatus,
  matchesNoticeboardSearch,
} from "@/lib/marketplace/free-noticeboard";
import type { FreeNoticePost } from "@/lib/marketplace/free-noticeboard-data";

const secondaryBtn =
  "inline-flex min-h-9 cursor-pointer items-center justify-center gap-1.5 rounded-xl border border-[#DCD9E6] bg-white px-3.5 py-2 text-xs font-bold text-[#14121A] transition-colors hover:border-[#4E2A84] hover:text-[#4E2A84] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#4E2A84] disabled:cursor-not-allowed disabled:opacity-50";
const primaryBtn =
  "inline-flex min-h-9 cursor-pointer items-center justify-center gap-1.5 rounded-xl bg-[#4E2A84] px-4 py-2 text-xs font-bold text-white transition-colors hover:bg-[#381C63] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#4E2A84] disabled:cursor-not-allowed disabled:opacity-50";
const dangerBtn =
  "inline-flex min-h-9 cursor-pointer items-center justify-center gap-1.5 rounded-xl bg-[#B42318] px-4 py-2 text-xs font-bold text-white transition-colors hover:bg-[#911C13] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#B42318] disabled:cursor-not-allowed disabled:opacity-50";
const fieldClass =
  "mt-1.5 w-full rounded-xl border border-[#DCD9E6] bg-white px-3.5 py-2.5 text-sm font-normal text-[#14121A] placeholder:text-[#858094] focus:border-[#4E2A84] focus:outline-none";
const dialogClass =
  "fixed inset-0 m-auto max-h-[calc(100dvh_-_2rem)] w-[calc(100%_-_2rem)] max-w-xl overflow-y-auto rounded-2xl border border-[#E2E0EB] bg-white p-0 text-[#14121A] shadow-2xl backdrop:bg-[#14121A]/50 backdrop:backdrop-blur-[2px]";
const emptyForm = { title: "", description: "", pickupLocation: "" };

type Photo = { path: string; url: string; local?: boolean };
type Confirm = {
  post: FreeNoticePost;
  action: "remove" | "renew" | "delete";
};

function getInitials(name: string): string {
  return (
    name
      .split(" ")
      .filter(Boolean)
      .map((w) => w[0])
      .join("")
      .slice(0, 2)
      .toUpperCase() || "BU"
  );
}

function relativeTime(ms: number, round: "ceil" | "floor") {
  const hours = Math[round](Math.max(0, ms) / 3_600_000);
  if (hours === 0) return "less than an hour";
  const days = Math.floor(hours / 24);
  const remainder = hours % 24;
  const dayText = days ? `${days} ${days === 1 ? "day" : "days"}` : "";
  const hourText = remainder
    ? `${remainder} ${remainder === 1 ? "hour" : "hours"}`
    : "";
  return [dayText, hourText].filter(Boolean).join(" ");
}

function statusPillClass(status: string): string {
  if (status === "Active") {
    return "bg-[#E8F6F6] text-[#008285] border-[#B8E6E6]";
  }
  if (status === "Expired") {
    return "bg-amber-50 text-amber-800 border-amber-200";
  }
  return "bg-[#F3F1F8] text-[#6B6779] border-[#E2E0EB]";
}

export function FreeItemsClient({
  posts,
  identity,
  donorEligible,
  userId,
  serverNow,
  focusedId,
}: {
  posts: FreeNoticePost[];
  identity: { name: string; matric: string };
  donorEligible: boolean;
  userId: string;
  serverNow: number;
  focusedId?: string;
}) {
  const router = useRouter();
  const now = useOrderClock(serverNow, 1000);
  const [tab, setTab] = useState<"browse" | "mine">("browse");
  const [search, setSearch] = useState("");
  const [removedIds, setRemovedIds] = useState<string[]>([]);
  const [deletedIds, setDeletedIds] = useState<string[]>([]);
  const [notice, setNotice] = useState("");
  const [error, setError] = useState("");
  const [pending, setPending] = useState(false);
  const [uploading, setUploading] = useState("");
  const [chatId, setChatId] = useState<string | null>(null);
  const [editing, setEditing] = useState<FreeNoticePost | null>(null);
  const [publishId, setPublishId] = useState("");
  const [form, setForm] = useState(emptyForm);
  const [photos, setPhotos] = useState<Photo[]>([]);
  const [gallery, setGallery] = useState<{
    post: FreeNoticePost;
    index: number;
  } | null>(null);
  const [confirm, setConfirm] = useState<Confirm | null>(null);
  const [reportTarget, setReportTarget] = useState<FreeNoticePost | null>(null);
  const [acknowledged, setAcknowledged] = useState(false);
  const composer = useRef<HTMLDialogElement>(null);
  const viewer = useRef<HTMLDialogElement>(null);
  const confirmation = useRef<HTMLDialogElement>(null);
  const confirmationPending = useRef(false);

  const canPublish =
    donorEligible && Boolean(identity.name && identity.matric);
  const visibleState = posts
    .filter((post) => !deletedIds.includes(post.id))
    .map((post) =>
      removedIds.includes(post.id) ? { ...post, status: "closed" } : post
    );
  const owned = visibleState
    .filter((post) => post.contributorId === userId)
    .sort(
      (a, b) =>
        Date.parse(b.renewedAt ?? b.publishedAt) -
        Date.parse(a.renewedAt ?? a.publishedAt)
    );
  const catalogue = visibleState
    .filter(
      (post) =>
        post.pickupLocation && getNoticeboardStatus(post, now) === "Active"
    )
    .sort(
      (a, b) =>
        Date.parse(b.renewedAt ?? b.publishedAt) -
        Date.parse(a.renewedAt ?? a.publishedAt)
    );
  const visible = (tab === "mine" ? owned : catalogue).filter((post) =>
    matchesNoticeboardSearch(post, search)
  );
  const focused = focusedId
    ? catalogue.find((post) => post.id === focusedId)
    : undefined;

  const viewedPost = gallery
    ? visibleState.find((post) => post.id === gallery.post.id)
    : undefined;
  const canViewGallery = Boolean(
    viewedPost &&
      (viewedPost.contributorId === userId || catalogue.includes(viewedPost))
  );
  useEffect(() => {
    if (!canViewGallery) viewer.current?.close();
  }, [canViewGallery]);

  function startComposer(post: FreeNoticePost | null) {
    setError("");
    setEditing(post);
    setForm(
      post
        ? {
            title: post.title,
            description: post.description,
            pickupLocation: post.pickupLocation ?? "",
          }
        : emptyForm
    );
    setPublishId(post?.id ?? crypto.randomUUID());
    setPhotos(
      post?.imagePaths.map((path, index) => ({
        path,
        url: freeNoticePhotoHref(post.id, index),
      })) ?? []
    );
    composer.current?.showModal();
  }

  function clearPhotos(deleteUploads: boolean) {
    const local = photos.filter((photo) => photo.local);
    for (const photo of local) URL.revokeObjectURL(photo.url);
    if (deleteUploads && local.length) {
      void getSupabaseBrowserClient()
        ?.storage.from("free-items")
        .remove(local.map((photo) => photo.path));
    }
    setPhotos([]);
  }

  async function upload(event: ChangeEvent<HTMLInputElement>) {
    const files = Array.from(event.target.files ?? []);
    event.target.value = "";
    if (!files.length) return;
    setError("");
    if (files.length + photos.length > FREE_PHOTO_LIMIT) {
      setError("Add up to 5 photos.");
      return;
    }
    if (
      files.some(
        (file) =>
          !Object.hasOwn(FREE_PHOTO_TYPES, file.type) ||
          file.size <= 0 ||
          file.size > FREE_PHOTO_BYTES
      )
    ) {
      setError("Use JPG, PNG or WebP photos up to 5 MB each.");
      return;
    }
    const supabase = getSupabaseBrowserClient();
    if (!supabase) {
      setError("Photo upload is unavailable.");
      return;
    }

    try {
      for (const [index, file] of files.entries()) {
        setUploading(`Uploading photo ${index + 1} of ${files.length}…`);
        const extension =
          FREE_PHOTO_TYPES[file.type as keyof typeof FREE_PHOTO_TYPES];
        const path = `${userId}/${crypto.randomUUID()}.${extension}`;
        const result = await supabase.storage
          .from("free-items")
          .upload(path, file, { contentType: file.type, upsert: false });
        if (result.error) {
          setError(
            `Could not upload ${file.name}. Try adding that photo again.`
          );
          break;
        }
        const url = URL.createObjectURL(file);
        setPhotos((previous) => [...previous, { path, url, local: true }]);
      }
    } catch {
      setError("Photo upload failed. Please try again.");
    } finally {
      setUploading("");
    }
  }

  function removePhoto(photo: Photo) {
    setPhotos((previous) =>
      previous.filter((entry) => entry.path !== photo.path)
    );
    if (photo.local) {
      URL.revokeObjectURL(photo.url);
      void getSupabaseBrowserClient()
        ?.storage.from("free-items")
        .remove([photo.path]);
    }
  }

  async function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (pending || uploading || !canPublish || !photos.length) return;
    setPending(true);
    setError("");
    try {
      const result = await writeFreePostAction({
        id: publishId,
        action: editing ? "edit" : "publish",
        post: { ...form, imagePaths: photos.map((photo) => photo.path) },
      });
      if (!result.ok) {
        setError(result.message);
        return;
      }
      clearPhotos(false);
      composer.current?.close();
      setNotice(result.message);
      router.refresh();
    } catch {
      setError("The post could not be saved. Please try again.");
    } finally {
      setPending(false);
    }
  }

  async function chat(post: FreeNoticePost) {
    if (chatId) return;
    setChatId(post.id);
    setNotice("");
    try {
      const result = await startConversationAction({
        sellerId: post.contributorId,
        freeNoticeId: post.id,
      });
      if (result.ok && result.href) router.push(result.href);
      else setNotice(result.error ?? "Could not open the conversation.");
    } catch {
      setNotice("Could not open the conversation. Try again.");
    } finally {
      setChatId(null);
    }
  }

  function openConfirm(post: FreeNoticePost, action: Confirm["action"]) {
    setError("");
    setAcknowledged(false);
    setConfirm({ post, action });
    confirmation.current?.showModal();
  }

  async function confirmAction(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (
      !confirm ||
      pending ||
      confirmationPending.current ||
      (confirm.action === "renew" && !acknowledged)
    ) {
      return;
    }
    confirmationPending.current = true;
    setError("");
    setPending(true);
    try {
      const result = await writeFreePostAction({
        id: confirm.post.id,
        action: confirm.action,
        acknowledged,
      });
      if (!result.ok) {
        setError(result.message);
        return;
      }
      if (confirm.action === "remove") {
        setRemovedIds((ids) => [...ids, confirm.post.id]);
      } else if (confirm.action === "renew") {
        setRemovedIds((ids) => ids.filter((id) => id !== confirm.post.id));
      } else if (confirm.action === "delete") {
        setDeletedIds((ids) => [...ids, confirm.post.id]);
      }
      setNotice(result.message);
      confirmation.current?.close();
      router.refresh();
    } catch {
      setError("Could not complete this action. Please try again.");
    } finally {
      confirmationPending.current = false;
      setPending(false);
    }
  }

  return (
    <div className="space-y-6">
      {/* Concept 2 Pastel Hero Banner (Search-First, No Post Button Inside) */}
      <section className="relative overflow-hidden rounded-3xl border border-[#E5DFF2] bg-gradient-to-r from-[#EFE4FC] via-[#F7F4FD] to-[#DCF6F6] px-5 py-8 text-center sm:px-8 sm:py-10">
        {/* Subtle decorative pastel orbs */}
        <span
          aria-hidden="true"
          className="pointer-events-none absolute -left-8 top-6 h-28 w-28 rounded-full bg-[#C7B0F2]/30 blur-2xl"
        />
        <span
          aria-hidden="true"
          className="pointer-events-none absolute -bottom-10 left-1/4 h-24 w-24 rounded-full bg-[#9FE3E4]/35 blur-2xl"
        />
        <span
          aria-hidden="true"
          className="pointer-events-none absolute -right-6 -top-6 h-32 w-32 rounded-full bg-[#8CE0E2]/35 blur-2xl"
        />
        <span
          aria-hidden="true"
          className="pointer-events-none absolute bottom-4 right-10 h-14 w-14 rounded-full bg-[#D9C6F7]/45 blur-xl"
        />

        <div className="relative z-10 mx-auto flex max-w-2xl flex-col items-center">
          <span className="inline-flex items-center rounded-full bg-white/80 px-3.5 py-1 text-[11px] font-bold uppercase tracking-[0.1em] text-[#4E2A84] ring-1 ring-[#4E2A84]/12 backdrop-blur-xs">
            UMSKAL Campus Sharing
          </span>

          <h1 className="mt-3 text-3xl font-extrabold tracking-[-0.03em] text-[#14121A] sm:text-4xl">
            Campus Free Items
          </h1>

          <p className="mt-1.5 text-sm text-[#4A4656] sm:text-base">
            Give what you don&apos;t need. Take what you can use.
          </p>

          {/* Centered Pill Search Bar */}
          <form
            onSubmit={(event) => event.preventDefault()}
            role="search"
            aria-label="Search free items"
            className="mt-5 flex h-12 w-full max-w-[540px] items-center rounded-full border border-[#E2E0EB] bg-white p-1.5 pl-4 shadow-[0_8px_24px_rgba(78,42,132,0.08)] transition focus-within:border-[#4E2A84]/55 focus-within:ring-4 focus-within:ring-[#4E2A84]/10"
          >
            <Search
              className="mr-2.5 h-4 w-4 shrink-0 text-[#4E2A84]"
              aria-hidden="true"
            />
            <span className="sr-only">Search free items</span>
            <input
              type="search"
              value={search}
              onChange={(event) => setSearch(event.target.value)}
              placeholder="Search items or campus location..."
              className="min-w-0 flex-1 bg-transparent text-sm text-[#14121A] placeholder:text-[#767185] focus:outline-none"
            />
            {search ? (
              <button
                type="button"
                onClick={() => setSearch("")}
                aria-label="Clear search"
                className="mr-1.5 flex h-7 w-7 shrink-0 cursor-pointer items-center justify-center rounded-full text-[#6B6779] transition hover:bg-[#F3F1F8] hover:text-[#14121A]"
              >
                <X className="h-3.5 w-3.5" aria-hidden="true" />
              </button>
            ) : null}
            <button
              type="submit"
              className="inline-flex h-9 shrink-0 cursor-pointer items-center justify-center rounded-full bg-[#4E2A84] px-5 text-xs font-bold text-white transition hover:bg-[#381C63] sm:text-sm"
            >
              Search
            </button>
          </form>

          <p className="mt-3 text-xs font-medium text-[#4A4656]">
            First-come, first-served &middot; Collect at campus spot &middot;
            Live for 3 days
          </p>
        </div>
      </section>

      {/* 8/4 Two-Column Workspace */}
      <div className="grid grid-cols-1 gap-6 lg:grid-cols-12 lg:items-start lg:gap-7">
        {/* Left Main Feed (8 cols) */}
        <div className="min-w-0 space-y-4 lg:col-span-8">
          {/* Segmented Tabs */}
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div
              className="inline-flex items-center gap-1 rounded-full border border-[#E2E0EB] bg-white p-1"
              aria-label="Free Items views"
              role="group"
            >
              <button
                type="button"
                aria-pressed={tab === "browse"}
                onClick={() => setTab("browse")}
                className={`inline-flex cursor-pointer items-center gap-2 rounded-full px-4 py-2 text-xs font-bold transition-colors sm:text-sm ${
                  tab === "browse"
                    ? "bg-[#4E2A84] text-white"
                    : "text-[#4A4656] hover:bg-[#F4F0FA] hover:text-[#4E2A84]"
                }`}
              >
                <span>Browse Free Items</span>
                <span
                  className={`tabular-nums rounded-full px-2 py-0.5 text-[11px] font-bold leading-none ${
                    tab === "browse"
                      ? "bg-white/20 text-white"
                      : "bg-[#F3F1F8] text-[#4A4656]"
                  }`}
                >
                  {catalogue.length}
                </span>
              </button>
              {donorEligible ? (
                <button
                  type="button"
                  aria-pressed={tab === "mine"}
                  onClick={() => setTab("mine")}
                  className={`inline-flex cursor-pointer items-center gap-2 rounded-full px-4 py-2 text-xs font-bold transition-colors sm:text-sm ${
                    tab === "mine"
                      ? "bg-[#4E2A84] text-white"
                      : "text-[#4A4656] hover:bg-[#F4F0FA] hover:text-[#4E2A84]"
                  }`}
                >
                  <span>My Posts</span>
                  <span
                    className={`tabular-nums rounded-full px-2 py-0.5 text-[11px] font-bold leading-none ${
                      tab === "mine"
                        ? "bg-white/20 text-white"
                        : "bg-[#F3F1F8] text-[#4A4656]"
                    }`}
                  >
                    {owned.length}
                  </span>
                </button>
              ) : null}
            </div>
          </div>

          {/* Conditional Notices */}
          {focusedId && !focused ? (
            <p
              role="status"
              className="flex items-center gap-2 rounded-xl border border-[#E2E0EB] bg-white px-4 py-3 text-sm font-medium text-[#4A4656]"
            >
              <Info
                className="h-4 w-4 shrink-0 text-[#4E2A84]"
                aria-hidden="true"
              />
              <span>This free item post is no longer available.</span>
            </p>
          ) : null}

          {notice ? (
            <p
              role="status"
              className="flex items-center gap-2 rounded-xl border border-[#B8E6E6] bg-[#EFFBFB] px-4 py-3 text-sm font-semibold text-[#008285]"
            >
              <CheckCircle2 className="h-4 w-4 shrink-0" aria-hidden="true" />
              <span>{notice}</span>
            </p>
          ) : null}

          {/* Empty State or 2-Column Catalogue Grid */}
          {visible.length === 0 ? (
            <div className="flex flex-col items-center gap-3 rounded-2xl border border-[#E2E0EB] bg-white px-6 py-12 text-center">
              <span className="flex h-12 w-12 items-center justify-center rounded-2xl border border-[#E5DFF2] bg-[#F4F0FA] text-[#4E2A84]">
                <Gift className="h-6 w-6" aria-hidden="true" />
              </span>
              <div>
                <p className="text-base font-bold text-[#14121A]">
                  {search
                    ? "No posts match your search"
                    : tab === "mine"
                      ? "You haven't posted any free items yet"
                      : "No free items are listed right now"}
                </p>
                <p className="mt-1 text-xs text-[#6B6779] sm:text-sm">
                  {search
                    ? "Try a different keyword or campus location."
                    : "Share textbooks, stationery, or spare items with fellow UMSKAL students."}
                </p>
              </div>
              {search ? (
                <button
                  className={secondaryBtn}
                  type="button"
                  onClick={() => setSearch("")}
                >
                  Clear Search
                </button>
              ) : canPublish ? (
                <button
                  className={primaryBtn}
                  type="button"
                  onClick={() => startComposer(null)}
                >
                  <Plus className="h-4 w-4" aria-hidden="true" />
                  <span>Post Free Item</span>
                </button>
              ) : null}
            </div>
          ) : (
            <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
              {visible.map((post) => {
                const own = post.contributorId === userId;
                const status = getNoticeboardStatus(post, now);
                const published = Date.parse(
                  post.renewedAt ?? post.publishedAt
                );
                const remaining = Date.parse(post.expiresAt) - now;
                const isFocused = post.id === focused?.id;

                return (
                  <article
                    id={`post-${post.id}`}
                    key={post.id}
                    className={`flex min-w-0 scroll-mt-24 flex-col overflow-hidden rounded-2xl border bg-white transition-colors hover:border-[#CFCBD9] ${
                      isFocused
                        ? "border-[#4E2A84] ring-2 ring-[#4E2A84]/15"
                        : "border-[#E2E0EB]"
                    }`}
                  >
                    {/* Option 3 Inset Rounded Photo Frame (mix-blend-multiply removes white-on-gray seams) */}
                    <div className="p-3 pb-0">
                      <button
                        type="button"
                        onClick={() => {
                          setGallery({ post, index: 0 });
                          viewer.current?.showModal();
                        }}
                        aria-label={`View photos and details for ${post.title}`}
                        className="relative block aspect-[4/3] w-full shrink-0 cursor-pointer overflow-hidden rounded-xl bg-[#F6F5F9] p-2 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#4E2A84] [&_img]:mix-blend-multiply"
                      >
                        <ListingImage
                          key={post.imagePaths[0]}
                          src={
                            post.imagePaths.length
                              ? freeNoticePhotoHref(post.id, 0)
                              : null
                          }
                          alt={post.title}
                          fit="contain"
                          fallback={
                            <span className="grid h-full place-items-center text-[#858094]">
                              <Camera className="h-6 w-6" aria-hidden="true" />
                            </span>
                          }
                        />
                        <span className="absolute left-2.5 top-2.5 rounded-full bg-[#008285] px-2.5 py-0.5 text-[10.5px] font-extrabold tracking-wide text-white shadow-xs">
                          FREE
                        </span>
                        {own && tab === "mine" ? (
                          <span
                            className={`absolute right-2.5 top-2.5 rounded-full border px-2.5 py-0.5 text-[10.5px] font-bold shadow-xs ${statusPillClass(status)}`}
                          >
                            {status}
                          </span>
                        ) : null}
                        {post.imagePaths.length > 1 ? (
                          <span className="absolute bottom-2.5 right-2.5 rounded-full bg-[#14121A]/75 px-2.5 py-0.5 text-[10px] font-bold text-white backdrop-blur-xs">
                            {post.imagePaths.length} photos
                          </span>
                        ) : null}
                      </button>
                    </div>

                    {/* Option 1 Text Hierarchy (Clean Inline Pickup, No Inner Boxes) */}
                    <div className="flex flex-1 flex-col gap-2 px-4 pb-4 pt-3.5">
                      <h2 className="break-words text-base font-bold leading-snug text-[#14121A]">
                        {post.title}
                      </h2>

                      <div className="flex items-center gap-1.5 text-xs text-[#6B6779]">
                        <span className="flex h-5 w-5 shrink-0 items-center justify-center rounded-full bg-[#EFEBF7] text-[9px] font-extrabold text-[#4E2A84]">
                          {getInitials(post.donor)}
                        </span>
                        <span className="truncate font-medium text-[#4A4656]">
                          {post.donor}
                        </span>
                        {post.donorMatric ? (
                          <span className="shrink-0 font-mono text-[11px] text-[#6B6779]">
                            &middot; {post.donorMatric}
                          </span>
                        ) : null}
                      </div>

                      <div className="flex items-start gap-1.5 text-xs text-[#14121A]">
                        <MapPin
                          className="mt-0.5 h-3.5 w-3.5 shrink-0 text-[#4E2A84]"
                          aria-hidden="true"
                        />
                        <p className="line-clamp-2 whitespace-pre-wrap break-words font-medium leading-relaxed">
                          {post.pickupLocation ??
                            "Add an exact pickup location before this post can be discovered."}
                        </p>
                      </div>

                      {post.description ? (
                        <p className="line-clamp-2 break-words text-xs leading-relaxed text-[#6B6779]">
                          {post.description}
                        </p>
                      ) : null}
                    </div>

                    {/* Flush Clean Footer */}
                    <footer className="flex items-center justify-between gap-2 border-t border-[#ECEAF3] bg-white px-4 py-3">
                      <div className="min-w-0 text-xs text-[#6B6779]">
                        <p
                          className="flex items-center gap-1.5 truncate"
                          title={
                            own && status === "Active"
                              ? `Published ${formatMytDateTime(post.renewedAt ?? post.publishedAt)} · Expires ${formatMytDateTime(post.expiresAt)}`
                              : undefined
                          }
                        >
                          <Clock
                            className="h-3.5 w-3.5 shrink-0"
                            aria-hidden="true"
                          />
                          {status === "Active" ? (
                            <span className="truncate font-semibold text-[#008285]">
                              Expires in {relativeTime(remaining, "ceil")}
                            </span>
                          ) : status === "Expired" ? (
                            <span className="truncate font-semibold text-amber-800">
                              Expired
                            </span>
                          ) : (
                            <span className="truncate">
                              {relativeTime(now - published, "floor")} ago
                            </span>
                          )}
                        </p>
                      </div>

                      <div className="flex shrink-0 items-center gap-1.5">
                        {own ? (
                          status !== "Moderated" ? (
                            <>
                              {canPublish &&
                              (status === "Active" || status === "Expired") ? (
                                <button
                                  type="button"
                                  title="Edit post"
                                  aria-label={`Edit ${post.title}`}
                                  onClick={() => startComposer(post)}
                                  className="flex h-8 w-8 cursor-pointer items-center justify-center rounded-full border border-[#DCD9E6] bg-white text-[#4A4656] transition hover:border-[#4E2A84] hover:bg-[#F4F0FA] hover:text-[#4E2A84]"
                                >
                                  <Pencil
                                    className="h-3.5 w-3.5"
                                    aria-hidden="true"
                                  />
                                </button>
                              ) : null}
                              {canPublish &&
                              (status === "Expired" || status === "Removed") &&
                              post.pickupLocation ? (
                                <button
                                  type="button"
                                  title="Renew for 3 days"
                                  aria-label={`Renew ${post.title} for 3 days`}
                                  onClick={() => openConfirm(post, "renew")}
                                  className="flex h-8 w-8 cursor-pointer items-center justify-center rounded-full bg-[#4E2A84] text-white transition hover:bg-[#381C63]"
                                >
                                  <RefreshCw
                                    className="h-3.5 w-3.5"
                                    aria-hidden="true"
                                  />
                                </button>
                              ) : null}
                              {status === "Active" ? (
                                <button
                                  type="button"
                                  title="Hide from public (can renew later)"
                                  aria-label={`Hide ${post.title} from public`}
                                  onClick={() => openConfirm(post, "remove")}
                                  className="flex h-8 w-8 cursor-pointer items-center justify-center rounded-full border border-[#DCD9E6] bg-white text-[#4A4656] transition hover:border-[#4E2A84] hover:bg-[#F4F0FA] hover:text-[#4E2A84]"
                                >
                                  <EyeOff
                                    className="h-3.5 w-3.5"
                                    aria-hidden="true"
                                  />
                                </button>
                              ) : null}
                              <button
                                type="button"
                                title="Delete permanently"
                                aria-label={`Delete ${post.title} permanently`}
                                onClick={() => openConfirm(post, "delete")}
                                className="flex h-8 w-8 cursor-pointer items-center justify-center rounded-full border border-[#F5C2C0] bg-white text-[#B42318] transition hover:bg-[#FEF2F2]"
                              >
                                <Trash2
                                  className="h-3.5 w-3.5"
                                  aria-hidden="true"
                                />
                              </button>
                            </>
                          ) : null
                        ) : (
                          <>
                            <button
                              type="button"
                              className="inline-flex h-8 cursor-pointer items-center justify-center gap-1.5 rounded-full bg-[#4E2A84] px-3.5 text-xs font-bold text-white transition hover:bg-[#381C63] disabled:opacity-50"
                              disabled={Boolean(chatId)}
                              onClick={() => chat(post)}
                            >
                              <MessageCircle
                                className="h-3.5 w-3.5"
                                aria-hidden="true"
                              />
                              <span>
                                {chatId === post.id ? "Opening…" : "Chat"}
                              </span>
                            </button>
                            <button
                              type="button"
                              title="Report post"
                              aria-label={`Report ${post.title}`}
                              onClick={() => setReportTarget(post)}
                              className="flex h-8 w-8 cursor-pointer items-center justify-center rounded-full border border-[#DCD9E6] bg-white text-[#6B6779] transition hover:border-[#F5C2C0] hover:bg-[#FEF2F2] hover:text-[#B42318]"
                            >
                              <Flag className="h-3.5 w-3.5" aria-hidden="true" />
                            </button>
                          </>
                        )}
                      </div>
                    </footer>
                  </article>
                );
              })}
            </div>
          )}
        </div>

        {/* Right Sticky Rail (4 cols) */}
        <aside className="space-y-4 lg:sticky lg:top-20 lg:col-span-4">
          {/* Card 1: How Free Items Works */}
          <section className="rounded-2xl border border-[#E2E0EB] bg-white p-5">
            <h2 className="text-base font-bold text-[#14121A]">
              How Free Items Works
            </h2>
            <ul className="mt-3.5 space-y-3 text-xs leading-relaxed text-[#4A4656] sm:text-sm">
              <li className="flex items-start gap-3">
                <span className="mt-0.5 flex h-7 w-7 shrink-0 items-center justify-center rounded-full bg-[#F4F0FA] text-[#4E2A84]">
                  <MapPin className="h-3.5 w-3.5" aria-hidden="true" />
                </span>
                <span>Place items at an accessible campus spot</span>
              </li>
              <li className="flex items-start gap-3">
                <span className="mt-0.5 flex h-7 w-7 shrink-0 items-center justify-center rounded-full bg-[#F4F0FA] text-[#4E2A84]">
                  <Camera className="h-3.5 w-3.5" aria-hidden="true" />
                </span>
                <span>Post photos &amp; exact pickup location</span>
              </li>
              <li className="flex items-start gap-3">
                <span className="mt-0.5 flex h-7 w-7 shrink-0 items-center justify-center rounded-full bg-[#E8F6F6] text-[#008285]">
                  <Clock className="h-3.5 w-3.5" aria-hidden="true" />
                </span>
                <span>First-come, first-served &middot; Live for 3 days</span>
              </li>
            </ul>
          </section>

          {/* Card 2: Share With Campus */}
          <section className="rounded-2xl border border-[#E5DFF2] bg-[#F4F0FA] p-5">
            <div className="flex items-center gap-2">
              <Gift
                className="h-5 w-5 shrink-0 text-[#4E2A84]"
                aria-hidden="true"
              />
              <h2 className="text-base font-bold text-[#14121A]">
                Share With Campus
              </h2>
            </div>
            <p className="mt-2 text-xs leading-relaxed text-[#4A4656] sm:text-sm">
              Have spare textbooks, notes, or dorm essentials? Help a fellow
              UMSKAL student out.
            </p>
            {donorEligible ? (
              canPublish ? (
                <button
                  type="button"
                  onClick={() => startComposer(null)}
                  className="mt-4 inline-flex min-h-10 w-full cursor-pointer items-center justify-center gap-2 rounded-full bg-[#4E2A84] px-4 py-2.5 text-sm font-bold text-white shadow-[0_3px_10px_rgba(78,42,132,0.2)] transition hover:bg-[#381C63]"
                >
                  <Plus className="h-4 w-4" aria-hidden="true" />
                  <span>Post Free Item</span>
                </button>
              ) : (
                <Link
                  href="/account#student-profile"
                  className="mt-4 inline-flex min-h-10 w-full items-center justify-center gap-2 rounded-full bg-[#4E2A84] px-4 py-2.5 text-sm font-bold text-white transition hover:bg-[#381C63]"
                >
                  Complete Profile to Post
                </Link>
              )
            ) : (
              <p className="mt-3 text-xs font-medium text-[#6B6779]">
                Eligible UMS student accounts can post giveaways here.
              </p>
            )}
          </section>
        </aside>
      </div>

      {/* Upgraded Post / Edit Free Item Modal */}
      <dialog
        ref={composer}
        className={dialogClass}
        aria-labelledby="free-compose-title"
        onCancel={(event) => {
          if (pending || uploading) event.preventDefault();
          else clearPhotos(true);
        }}
      >
        <form onSubmit={save} className="flex flex-col">
          <div className="flex items-center justify-between gap-3 border-b border-[#ECEAF3] px-5 py-4 sm:px-6">
            <div className="flex items-center gap-2.5">
              <span className="flex h-8 w-8 items-center justify-center rounded-xl bg-[#F4F0FA] text-[#4E2A84]">
                <Gift className="h-4 w-4" aria-hidden="true" />
              </span>
              <h2
                id="free-compose-title"
                className="text-lg font-bold text-[#14121A]"
              >
                {editing ? "Edit Free Item Post" : "Post Free Item"}
              </h2>
            </div>
            <button
              type="button"
              disabled={pending || Boolean(uploading)}
              aria-label="Close modal"
              onClick={() => {
                clearPhotos(true);
                composer.current?.close();
              }}
              className="flex h-8 w-8 cursor-pointer items-center justify-center rounded-lg text-[#6B6779] transition hover:bg-[#F3F1F8] hover:text-[#14121A] disabled:opacity-50"
            >
              <X className="h-4 w-4" aria-hidden="true" />
            </button>
          </div>

          <div className="space-y-4 px-5 py-5 sm:px-6">
            {/* Verified Donor Strip (replaces readonly text inputs) */}
            <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-[#E5DFF2] bg-[#F8F7FC] px-3.5 py-2.5 text-xs">
              <div className="flex items-center gap-2">
                <ShieldCheck
                  className="h-4 w-4 shrink-0 text-[#008285]"
                  aria-hidden="true"
                />
                <span className="font-bold text-[#14121A]">
                  {identity.name}
                </span>
              </div>
              <span className="rounded-full border border-[#E2E0EB] bg-white px-2.5 py-0.5 font-mono text-[11px] font-semibold text-[#4E2A84]">
                {identity.matric}
              </span>
            </div>

            <label className="block text-xs font-bold text-[#14121A]">
              Item Name
              <input
                className={fieldClass}
                required
                minLength={5}
                maxLength={100}
                placeholder="e.g. Free textbooks and stationery"
                value={form.title}
                onChange={(event) =>
                  setForm({ ...form, title: event.target.value })
                }
              />
            </label>

            <div>
              <label className="block text-xs font-bold text-[#14121A]">
                Pickup Location
                <textarea
                  className={fieldClass}
                  required
                  minLength={5}
                  maxLength={500}
                  rows={2}
                  placeholder="e.g. Blok Alpha, Level 1, on the table beside the common room entrance"
                  aria-describedby="free-pickup-help"
                  value={form.pickupLocation}
                  onChange={(event) =>
                    setForm({ ...form, pickupLocation: event.target.value })
                  }
                />
              </label>
              <p
                id="free-pickup-help"
                className="mt-1 text-[11px] leading-relaxed text-[#6B6779]"
              >
                State the exact accessible campus location where you placed the
                items. Keep private room addresses out of the post.
              </p>
            </div>

            <label className="block text-xs font-bold text-[#14121A]">
              Description{" "}
              <span className="font-normal text-[#6B6779]">(optional)</span>
              <textarea
                className={fieldClass}
                maxLength={2000}
                rows={3}
                placeholder="Share condition, quantity, or any helpful pickup notes..."
                value={form.description}
                onChange={(event) =>
                  setForm({ ...form, description: event.target.value })
                }
              />
            </label>

            {/* Custom Photo Upload Dropzone */}
            <div>
              <div className="flex items-center justify-between gap-2">
                <span className="text-xs font-bold text-[#14121A]">
                  Item Photos ({photos.length}/{FREE_PHOTO_LIMIT})
                </span>
                <span className="text-[11px] text-[#6B6779]">
                  JPG, PNG or WebP &middot; max 5 MB each
                </span>
              </div>

              <label
                className={`mt-1.5 flex cursor-pointer flex-col items-center justify-center gap-1.5 rounded-xl border border-dashed px-4 py-5 text-center transition ${
                  Boolean(uploading) ||
                  pending ||
                  photos.length >= FREE_PHOTO_LIMIT
                    ? "cursor-not-allowed border-[#E2E0EB] bg-[#F7F7F9] text-[#858094]"
                    : "border-[#C4B5DF] bg-[#FAF8FE] text-[#4E2A84] hover:border-[#4E2A84] hover:bg-[#F4F0FA]"
                }`}
              >
                <ImagePlus className="h-5 w-5" aria-hidden="true" />
                <span className="text-xs font-bold">
                  {uploading
                    ? uploading
                    : photos.length >= FREE_PHOTO_LIMIT
                      ? "Maximum 5 photos added"
                      : "Click to upload photos"}
                </span>
                <input
                  type="file"
                  accept="image/jpeg,image/png,image/webp"
                  multiple
                  onChange={upload}
                  disabled={
                    Boolean(uploading) ||
                    pending ||
                    photos.length >= FREE_PHOTO_LIMIT
                  }
                  className="sr-only"
                />
              </label>

              {photos.length > 0 ? (
                <div className="mt-3 flex flex-wrap gap-2.5">
                  {photos.map((photo, index) => (
                    <div
                      key={photo.path}
                      className="relative size-20 overflow-hidden rounded-xl border border-[#E2E0EB] bg-[#F7F7F9] p-0.5"
                    >
                      <ListingImage
                        src={photo.url}
                        alt={`Photo ${index + 1}`}
                        fit="contain"
                        fallback={null}
                      />
                      <button
                        type="button"
                        disabled={pending || Boolean(uploading)}
                        onClick={() => removePhoto(photo)}
                        aria-label={`Remove photo ${index + 1}`}
                        className="absolute right-1 top-1 flex h-6 w-6 cursor-pointer items-center justify-center rounded-full bg-[#14121A]/75 text-white transition hover:bg-[#B42318]"
                      >
                        <X className="h-3.5 w-3.5" aria-hidden="true" />
                      </button>
                    </div>
                  ))}
                </div>
              ) : null}
            </div>

            {!editing ? (
              <p className="rounded-xl border border-[#ECEAF3] bg-[#F8F7FC] px-3.5 py-2.5 text-xs leading-relaxed text-[#4A4656]">
                Your post stays visible for 3 days. You can remove it early once
                collected, or renew it after expiry if items remain available.
              </p>
            ) : null}

            {error ? (
              <p
                role="alert"
                className="flex items-start gap-2 rounded-xl border border-[#F5C2C0] bg-[#FEF2F2] px-3.5 py-2.5 text-xs font-semibold text-[#B42318]"
              >
                <AlertCircle
                  className="mt-0.5 h-4 w-4 shrink-0"
                  aria-hidden="true"
                />
                <span>{error}</span>
              </p>
            ) : null}
          </div>

          <div className="flex flex-wrap items-center justify-end gap-2.5 border-t border-[#ECEAF3] bg-[#FAF9FD] px-5 py-3.5 sm:px-6">
            <button
              className={secondaryBtn}
              type="button"
              disabled={pending || Boolean(uploading)}
              onClick={() => {
                clearPhotos(true);
                composer.current?.close();
              }}
            >
              Cancel
            </button>
            <button
              className={primaryBtn}
              type="submit"
              disabled={pending || Boolean(uploading) || !photos.length}
            >
              {pending
                ? "Saving…"
                : editing
                  ? "Save Changes"
                  : "Publish Free Item"}
            </button>
          </div>
        </form>
      </dialog>

      {/* Photo Viewer Modal */}
      <dialog
        ref={viewer}
        className={dialogClass}
        aria-labelledby="free-gallery-title"
      >
        {gallery && canViewGallery ? (
          <div>
            <div className="flex items-center justify-between gap-3 border-b border-[#ECEAF3] px-5 py-4 sm:px-6">
              <h2
                id="free-gallery-title"
                className="truncate text-lg font-bold text-[#14121A]"
              >
                {gallery.post.title}
              </h2>
              <button
                type="button"
                onClick={() => viewer.current?.close()}
                aria-label="Close photos"
                className="flex h-8 w-8 shrink-0 cursor-pointer items-center justify-center rounded-lg text-[#6B6779] transition hover:bg-[#F3F1F8] hover:text-[#14121A]"
              >
                <X className="h-4 w-4" aria-hidden="true" />
              </button>
            </div>

            <div className="p-5 sm:p-6">
              <div className="mx-auto aspect-[4/3] max-h-[48dvh] overflow-hidden rounded-xl border border-[#E2E0EB] bg-[#F7F7F9] p-2">
                <ListingImage
                  key={gallery.post.imagePaths[gallery.index]}
                  src={freeNoticePhotoHref(gallery.post.id, gallery.index)}
                  alt={gallery.post.title}
                  fit="contain"
                  fallback={null}
                />
              </div>

              {gallery.post.imagePaths.length > 1 ? (
                <div className="mt-3 flex flex-wrap gap-2">
                  {gallery.post.imagePaths.map((path, index) => (
                    <button
                      type="button"
                      key={path}
                      aria-pressed={gallery.index === index}
                      onClick={() => setGallery({ ...gallery, index })}
                      className={
                        gallery.index === index ? primaryBtn : secondaryBtn
                      }
                    >
                      Photo {index + 1}
                    </button>
                  ))}
                </div>
              ) : null}

              {gallery.post.pickupLocation ? (
                <div className="mt-4 flex items-start gap-2 rounded-xl border border-[#E5DFF2] bg-[#F4F0FA]/70 px-3.5 py-2.5 text-xs text-[#4A4656]">
                  <MapPin
                    className="mt-0.5 h-3.5 w-3.5 shrink-0 text-[#4E2A84]"
                    aria-hidden="true"
                  />
                  <p className="whitespace-pre-wrap break-words">
                    <strong className="font-bold text-[#14121A]">
                      Pickup:{" "}
                    </strong>
                    {gallery.post.pickupLocation}
                  </p>
                </div>
              ) : null}

              {gallery.post.description ? (
                <p className="mt-3 whitespace-pre-wrap break-words text-sm leading-relaxed text-[#4A4656]">
                  {gallery.post.description}
                </p>
              ) : null}
            </div>
          </div>
        ) : null}
      </dialog>

      {/* Confirm / Report Modal */}
      <dialog
        ref={confirmation}
        className={dialogClass}
        aria-labelledby="free-confirm-title"
        onCancel={(event) => {
          if (pending) event.preventDefault();
        }}
      >
        {confirm ? (
          <form onSubmit={confirmAction}>
            <div className="flex items-center justify-between gap-3 border-b border-[#ECEAF3] px-5 py-4 sm:px-6">
              <h2
                id="free-confirm-title"
                className="text-lg font-bold text-[#14121A]"
              >
                {confirm.action === "renew"
                  ? "Renew this free item post?"
                  : confirm.action === "remove"
                    ? "Hide this post from public?"
                    : "Delete this post permanently?"}
              </h2>
              <button
                type="button"
                disabled={pending}
                aria-label="Close dialog"
                onClick={() => confirmation.current?.close()}
                className="flex h-8 w-8 cursor-pointer items-center justify-center rounded-lg text-[#6B6779] transition hover:bg-[#F3F1F8] hover:text-[#14121A]"
              >
                <X className="h-4 w-4" aria-hidden="true" />
              </button>
            </div>

            <div className="space-y-4 px-5 py-5 sm:px-6">
              {confirm.action === "renew" ? (
                <>
                  <p className="text-sm text-[#4A4656]">
                    Only renew this post if the items are still available at the
                    stated pickup location.
                  </p>
                  <label className="flex cursor-pointer items-start gap-2.5 rounded-xl border border-[#E2E0EB] bg-[#FAF9FD] p-3 text-xs font-semibold text-[#14121A] sm:text-sm">
                    <input
                      type="checkbox"
                      checked={acknowledged}
                      onChange={(event) =>
                        setAcknowledged(event.target.checked)
                      }
                      className="mt-0.5 size-4 shrink-0 accent-[#4E2A84]"
                    />
                    <span>
                      I confirm that these items are still available for
                      collection.
                    </span>
                  </label>
                </>
              ) : null}

              {confirm.action === "remove" ? (
                <p className="text-sm text-[#4A4656]">
                  This post will be closed and hidden from the Free Items
                  noticeboard. You can still renew or delete it later from My
                  Posts.
                </p>
              ) : null}

              {confirm.action === "delete" ? (
                <div className="space-y-2 text-sm text-[#4A4656]">
                  <p>
                    Are you sure you want to permanently delete{" "}
                    <strong className="text-[#14121A]">
                      {confirm.post.title}
                    </strong>
                    ?
                  </p>
                  <p className="rounded-xl border border-[#F5C2C0] bg-[#FEF2F2] px-3.5 py-2.5 text-xs font-medium text-[#B42318]">
                    This permanently deletes the post and its uploaded photos
                    from My Posts. This action cannot be undone.
                  </p>
                </div>
              ) : null}

              {error ? (
                <p
                  role="alert"
                  className="flex items-start gap-2 rounded-xl border border-[#F5C2C0] bg-[#FEF2F2] px-3.5 py-2.5 text-xs font-semibold text-[#B42318]"
                >
                  <AlertCircle
                    className="mt-0.5 h-4 w-4 shrink-0"
                    aria-hidden="true"
                  />
                  <span>{error}</span>
                </p>
              ) : null}
            </div>

            <div className="flex flex-wrap items-center justify-end gap-2.5 border-t border-[#ECEAF3] bg-[#FAF9FD] px-5 py-3.5 sm:px-6">
              <button
                className={secondaryBtn}
                type="button"
                disabled={pending}
                onClick={() => confirmation.current?.close()}
              >
                Cancel
              </button>
              <button
                className={confirm.action === "renew" ? primaryBtn : dangerBtn}
                type="submit"
                disabled={
                  pending || (confirm.action === "renew" && !acknowledged)
                }
              >
                {pending
                  ? "Saving…"
                  : confirm.action === "renew"
                    ? "Renew for 3 Days"
                    : confirm.action === "remove"
                      ? "Hide Post"
                      : "Delete Permanently"}
              </button>
            </div>
          </form>
        ) : null}
      </dialog>

      <ReportDialog
        open={Boolean(reportTarget)}
        targetKind="free_notice"
        targetId={reportTarget?.id ?? ""}
        targetLabel={reportTarget?.title ?? "Free Item"}
        onClose={() => setReportTarget(null)}
        onSubmitted={({ message }) => setNotice(message)}
      />
    </div>
  );
}
