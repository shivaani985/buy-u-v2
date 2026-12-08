export type AdminNavCounterKey = "openReports" | "activeDisputes";

export interface AdminNavItem {
  href: string;
  label: string;
  icon:
    | "LayoutDashboard"
    | "ChartNoAxesCombined"
    | "Users"
    | "Package"
    | "Gift"
    | "Star"
    | "Flag"
    | "ShieldAlert"
    | "Wallet"
    | "CreditCard"
    | "Receipt"
    | "Banknote"
    | "Layers"
    | "ClipboardList";
  counterKey?: AdminNavCounterKey;
}

export interface AdminNavGroup {
  heading: string;
  items: AdminNavItem[];
}

export const ADMIN_NAV_GROUPS: AdminNavGroup[] = [
  {
    heading: "OVERVIEW",
    items: [
      { href: "/admin", label: "Dashboard", icon: "LayoutDashboard" },
      { href: "/admin/entrepreneurship", label: "Student Entrepreneurship", icon: "ChartNoAxesCombined" },
    ],
  },
  {
    heading: "MARKETPLACE",
    items: [
      { href: "/admin/users", label: "Users & Sellers", icon: "Users" },
      { href: "/admin/listings", label: "Listings", icon: "Package" },
      { href: "/admin/free-items", label: "Free Items", icon: "Gift" },
      { href: "/admin/reviews", label: "Reviews", icon: "Star" },
      { href: "/admin/rewards", label: "Rewards", icon: "Gift" },
    ],
  },
  {
    heading: "TRUST & SAFETY",
    items: [
      { href: "/admin/reports", label: "Reports", icon: "Flag", counterKey: "openReports" },
      { href: "/admin/disputes", label: "Disputes", icon: "ShieldAlert", counterKey: "activeDisputes" },
    ],
  },
  {
    heading: "FINANCIAL MANAGEMENT",
    items: [
      { href: "/admin/financials", label: "Financial Overview", icon: "Wallet" },
      { href: "/admin/payments", label: "Payments", icon: "CreditCard" },
      { href: "/admin/refunds", label: "Refunds", icon: "Receipt" },
      { href: "/admin/withdrawals", label: "Withdrawals", icon: "Banknote" },
    ],
  },
  {
    heading: "ADMINISTRATION",
    items: [
      { href: "/admin/catalogue", label: "Categories & Collection Areas", icon: "Layers" },
      { href: "/admin/audit-logs", label: "Audit Logs", icon: "ClipboardList" },
    ],
  },
];

export function isAdminNavItemActive(pathname: string, href: string): boolean {
  if (href === "/admin") return pathname === "/admin";
  return pathname === href || pathname.startsWith(`${href}/`);
}

export function getAdminBreadcrumbLabel(pathname: string): string {
  for (const group of ADMIN_NAV_GROUPS) {
    for (const item of group.items) {
      if (isAdminNavItemActive(pathname, item.href)) {
        return item.label;
      }
    }
  }
  return "Dashboard";
}
