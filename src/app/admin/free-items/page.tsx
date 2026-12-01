import type { Metadata } from "next";
import { AdminFreeItemsClient } from "@/components/admin/AdminFreeItemsClient";
import { AdminAccessDenied } from "@/components/admin/ui/AdminAccessDenied";
import {
  loadAdminFreeItemsData,
  requireActiveAdminSession,
} from "@/lib/admin/route-data";

export const metadata: Metadata = {
  title: "Free Items — Admin Console",
  description: "Moderate campus non-commercial Free Items noticeboard posts.",
};

export const dynamic = "force-dynamic";

export default async function AdminFreeItemsPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | undefined>>;
}) {
  const auth = await requireActiveAdminSession();
  if (!auth.authorized) return <AdminAccessDenied />;

  const sp = await searchParams;
  const data = await loadAdminFreeItemsData(sp);

  return <AdminFreeItemsClient data={data} />;
}
