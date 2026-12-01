import { formatCurrencySen } from "../format.ts";
import { buildAnalyticsCsv, type AnalyticsDateWindow, type computeSellerAnalytics } from "./metrics.ts";

const mytDateTime = new Intl.DateTimeFormat("en-MY", {
  dateStyle: "medium", timeStyle: "medium", timeZone: "Asia/Kuala_Lumpur", hourCycle: "h23",
});

export function formatSellerReportingPeriod(window: AnalyticsDateWindow) {
  const end = mytDateTime.format(window.endMs);
  if (window.startMs === null) return `All time before ${end} MYT`;
  return `${mytDateTime.format(window.startMs)} to ${end} MYT (end exclusive)`;
}

export function buildSellerAnalyticsCsv(
  analytics: ReturnType<typeof computeSellerAnalytics>,
  window: AnalyticsDateWindow,
  period: string,
  generatedAt: number
): string {
  const { kpis } = analytics;
  const cohort = "Verified seller orders grouped by original payment date, including refunded orders.";
  const refunds = "Successful refunds adjust their original paid order cohort regardless of execution date.";
  const metrics: Array<[string, string, string | number, string]> = [
    ["Report", "Effective Reporting Start", window.startMs === null ? "All time" : new Date(window.startMs).toISOString(), "Inclusive. Timestamps are UTC; calendar dates use Asia/Kuala_Lumpur."],
    ["Report", "Effective Reporting End", new Date(window.endMs).toISOString(), "Exclusive."],
    ["Report", "Generated At", new Date(generatedAt).toISOString(), "UTC."],
    ["Sales", "Gross Verified Sales", formatCurrencySen(kpis.grossSalesSen), `${cohort} Excludes FPX fees.`],
    ["Sales", "Successful Refunds on These Orders", formatCurrencySen(kpis.executedRefundsSen), refunds],
    ["Sales", "Net Sales", formatCurrencySen(kpis.netSalesSen), `Gross verified sales less successful refunds. ${refunds}`],
    ["Sales", "Adjusted Platform Commission", formatCurrencySen(kpis.netCommissionSen), "Stored commission less successful commission reversals."],
    ["Sales", "Net Seller Earnings (Before Expenses)", formatCurrencySen(kpis.netSellerEarningsSen), "Stored earnings less successful seller deductions. This is a reporting figure independent of withdrawals and expenses."],
    ["Sales", "Average Order Value", kpis.averageOrderValueSen === null ? "N/A" : formatCurrencySen(kpis.averageOrderValueSen), "Net sales per verified paid order. Fully refunded orders contribute zero net sales and remain in the denominator."],
    ["Sales", "Unattributed Listing Revenue", formatCurrencySen(analytics.unattributedRevenueSen), "Net sales without a usable listing ID or purchased price weights."],
    ["Orders", "Verified Paid Orders", kpis.verifiedOrders, cohort],
    ["Orders", "Completed Orders", kpis.completedOrders, "Orders in the selected paid cohort currently marked completed."],
    ["Orders", "Physical Units Purchased", kpis.physicalUnitsPurchased, "Original paid physical quantities, including refunded orders. Excludes services."],
    ["Engagement", "Recorded Listing Views", kpis.totalViews, "Recorded signed-in viewer/listing days in this period; excludes seller self-views."],
    ["Engagement", "Current Favourites", kpis.totalFavourites, "Current snapshot, independent of the selected period."],
    ["Services", "Verified Paid Service Orders", kpis.paidServiceOrders, "Distinct paid orders with purchased service lines. Excludes legacy requests."],
    ["Services", "Completed Paid Service Orders", kpis.completedServices, "Verified paid service orders in this cohort currently marked completed."],
    ["Reviews", "All-Time Verified Rating", kpis.averageRating ?? "N/A", "Mean stars from visible verified reviews across all time."],
    ["Reviews", "All-Time Verified Review Count", kpis.reviewCount, "Visible verified reviews across all time."],
  ];
  return buildAnalyticsCsv(metrics.map(([section, metric, value, note]) => ({ period, section, metric, value: String(value), note })));
}
