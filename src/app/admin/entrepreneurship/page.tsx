import type { Metadata } from "next";
import { AdminEntrepreneurshipClient } from "@/components/admin/AdminEntrepreneurshipClient";
import { AdminAccessDenied } from "@/components/admin/ui/AdminAccessDenied";
import {
  loadAdminEntrepreneurshipData,
  requireActiveAdminSession,
} from "@/lib/admin/route-data";

export const metadata: Metadata = {
  title: "Student Entrepreneurship — Admin Console",
  description: "Student business revenue, seller cohorts, and campus entrepreneurship analytics.",
};

export const dynamic = "force-dynamic";

export default async function AdminEntrepreneurshipPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | undefined>>;
}) {
  const auth = await requireActiveAdminSession();
  if (!auth.authorized) return <AdminAccessDenied />;

  const sp = await searchParams;
  const data = await loadAdminEntrepreneurshipData(sp);

  return <AdminEntrepreneurshipClient data={data} />;
}
