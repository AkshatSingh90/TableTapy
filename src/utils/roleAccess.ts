export type TerminalRole = "OWNER" | "MANAGER" | "CASHIER";

export interface RoleAccessConfig {
  ownerLockPin: string; // 4-digit PIN used to unlock Owner Admin from Cashier/Manager mode
}

const ROLE_KEY_PREFIX = "tabletapy_terminal_role_";
const PIN_KEY_PREFIX = "tabletapy_owner_lock_pin_";

export function extractOwnerLockPin(restaurantRecord?: any): string {
  if (restaurantRecord?.bg_image) {
    try {
      const parsed =
        typeof restaurantRecord.bg_image === "string"
          ? JSON.parse(restaurantRecord.bg_image)
          : restaurantRecord.bg_image;
      const pin = parsed?.roleAccess?.ownerLockPin;
      if (pin && /^\d{4}$/.test(String(pin))) {
        return String(pin);
      }
    } catch {}
  }
  if (typeof window !== "undefined" && restaurantRecord?.id) {
    const saved = localStorage.getItem(`${PIN_KEY_PREFIX}${restaurantRecord.id}`);
    if (saved && /^\d{4}$/.test(saved)) return saved;
  }
  return "";
}

export function getStoredTerminalRole(restaurantId?: string | null): TerminalRole {
  if (typeof window === "undefined") return "OWNER";
  try {
    const key = restaurantId ? `${ROLE_KEY_PREFIX}${restaurantId}` : `${ROLE_KEY_PREFIX}default`;
    const val = (localStorage.getItem(key) || "OWNER").toUpperCase();
    if (val === "CASHIER" || val === "MANAGER" || val === "OWNER") {
      return val;
    }
  } catch {}
  return "OWNER";
}

export function setStoredTerminalRole(role: TerminalRole, restaurantId?: string | null): void {
  if (typeof window === "undefined") return;
  try {
    const key = restaurantId ? `${ROLE_KEY_PREFIX}${restaurantId}` : `${ROLE_KEY_PREFIX}default`;
    localStorage.setItem(key, role);
    window.dispatchEvent(new CustomEvent("tabletapy_role_changed", { detail: role }));
  } catch {}
}

export function canRoleAccessPath(role: TerminalRole, pathname: string): boolean {
  if (role === "OWNER") return true;

  if (role === "CASHIER") {
    return (
      pathname.startsWith("/dashboard/pos") ||
      pathname.startsWith("/dashboard/kds") ||
      pathname.startsWith("/dashboard/orders") ||
      pathname === "/dashboard/preview-header"
    );
  }

  // MANAGER: Floor, Kitchen, POS, Menu, Tables, Customers — locked out of Financial Reports, Invoices, Tax Settings & Staff PIN edits
  const managerBlockedPrefixes = [
    "/admin",
    "/dashboard/reports",
    "/dashboard/invoices",
    "/dashboard/settings",
    "/dashboard/staffs",
    "/dashboard/promotions",
  ];
  if (pathname === "/dashboard") return false;
  return !managerBlockedPrefixes.some((p) => pathname.startsWith(p));
}
