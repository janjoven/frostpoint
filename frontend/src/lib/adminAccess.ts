import type { User } from "../store";

export const ADMIN_PAGES = [
  { key: "dashboard", label: "Dashboard", path: "/admin" },
  { key: "orders", label: "Orders & delivery", path: "/admin/orders" },
  { key: "products", label: "Products", path: "/admin/products" },
  { key: "reports", label: "Reports", path: "/admin/reports" },
  { key: "users", label: "Users", path: "/admin/users" },
  { key: "broadcast", label: "Broadcast", path: "/admin/broadcast" },
  { key: "settings", label: "Settings & rates", path: "/admin/settings" },
  { key: "support", label: "Support chat", path: "/admin/support" },
  { key: "activity", label: "Activity log", path: "/admin/activity" },
] as const;

export type AdminPage = typeof ADMIN_PAGES[number]["key"];
export const LEGACY_STAFF_PAGES: AdminPage[] = ["dashboard", "orders", "products", "reports", "broadcast", "settings", "support"];

export function canAccess(user: User, page: AdminPage): boolean {
  return user.role === "admin" || user.role === "owner" ||
    (user.role === "staff" && (user.page_access ?? LEGACY_STAFF_PAGES).includes(page));
}

export function adminHome(user: User): string {
  return ADMIN_PAGES.find((page) => canAccess(user, page.key))?.path ?? "/admin";
}
