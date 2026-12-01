import { NextResponse, type NextRequest } from "next/server";
import { computeSellerAnalytics, resolveSellerReportingWindow } from "@/lib/analytics/metrics";
import { loadSellerAnalyticsDataset } from "@/lib/analytics/seller-data";
import { buildSellerAnalyticsCsv } from "@/lib/analytics/seller-report";
import { evaluateSellerEligibility } from "@/lib/seller/validation";
import { getSessionSummary } from "@/lib/supabase/server";
import { getServerServiceClient } from "@/lib/supabase/service";

export async function GET(request: NextRequest) {
  const session = await getSessionSummary();
  if (!evaluateSellerEligibility(session).eligible || !session.profile?.id) {
    return NextResponse.json({ error: "Seller authentication required." }, { status: 403 });
  }

  const params = request.nextUrl.searchParams;
  const start = params.get("start")?.trim();
  const end = params.get("end")?.trim();
  const generatedAt = Date.now();
  const rawAsOf = params.get("asOf");
  const asOf = rawAsOf === null ? generatedAt : Number(rawAsOf);
  const duplicates = ["range", "start", "end", "asOf"].some((key) => params.getAll(key).length > 1);
  const window = resolveSellerReportingWindow(params.get("range"), asOf, start, end);
  if (!window || duplicates || !Number.isSafeInteger(asOf) || asOf <= 0 || asOf > generatedAt) {
    return NextResponse.json({ error: "Invalid reporting period." }, { status: 400 });
  }

  const sellerId = session.profile.id;
  const dataset = await loadSellerAnalyticsDataset(getServerServiceClient(), sellerId);
  if (!dataset) return NextResponse.json({ error: "Analytics data is temporarily unavailable." }, { status: 503 });

  const analytics = computeSellerAnalytics(sellerId, dataset, window);
  const period = window.key === "custom" ? `${start}_to_${end}` : window.key;
  return new NextResponse(buildSellerAnalyticsCsv(analytics, window, period, generatedAt), {
    headers: {
      "Content-Type": "text/csv; charset=utf-8",
      "Content-Disposition": `attachment; filename="buyu-seller-analytics-${period}.csv"`,
      "Cache-Control": "private, no-store",
    },
  });
}
