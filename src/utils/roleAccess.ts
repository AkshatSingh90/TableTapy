import { patchRestaurantBgConfig } from "@/utils/adminConfig";
import { getCloudApiUrl, normalizeAppPathname } from "@/utils/appRuntime";

export type TerminalRole = "OWNER" | "MANAGER" | "CASHIER";

export interface RoleAccessConfig {
  ownerLockPin: string; // 4-digit PIN set by Admin to lock sensitive pages from POS staff
  updatedAt?: string;
}

const ROLE_KEY_PREFIX = "tabletapy_terminal_role_";
const PIN_KEY_PREFIX = "tabletapy_owner_lock_pin_";
const UNLOCKED_SESSION_PREFIX = "tabletapy_admin_unlocked_";
export const ADMIN_PIN_UPDATED_EVENT = "tabletapy_admin_pin_updated";

const ADMIN_PIN_PROTECTED_EXACT = new Set<string>(["/dashboard"]);

const ADMIN_PIN_PROTECTED_PREFIXES = [
  "/dashboard/reports",
  "/dashboard/invoices",
  "/dashboard/menu",
  "/designer_app",
  "/dashboard/inventory",
  "/dashboard/customers",
  "/dashboard/promotions",
  "/dashboard/locations",
  "/dashboard/staffs",
  "/dashboard/settings",
  "/dashboard/studio",
  "/dashboard/feedback",
  "/dashboard/reservations",
];

/**
 * Operational staff screens (POS, KDS, Orders, Captain) never ask for the Admin PIN.
 * Everything else (Dashboard, Reports, Invoices, Menu Designer, Settings, Inventory, etc.) requires Admin PIN.
 */
export function isAdminPinProtectedPath(pathname: string): boolean {
  if (!pathname) return false;
  const clean = normalizeAppPathname(pathname);
  if (ADMIN_PIN_PROTECTED_EXACT.has(clean)) return true;
  return ADMIN_PIN_PROTECTED_PREFIXES.some(
    (prefix) => clean === prefix || clean.startsWith(`${prefix}/`)
  );
}

export function isOwnerLockPinConfigured(restaurantRecord?: any): boolean {
  if (restaurantRecord?.bg_image) {
    try {
      const parsed =
        typeof restaurantRecord.bg_image === "string"
          ? JSON.parse(restaurantRecord.bg_image)
          : restaurantRecord.bg_image;
      const ra = parsed?.roleAccess;
      if (ra?.ownerLockPinConfigured || ra?.ownerLockPinHash || (ra?.ownerLockPin && /^\d{4}$/.test(String(ra.ownerLockPin)))) {
        return true;
      }
    } catch {}
  }
  if (typeof window !== "undefined" && restaurantRecord?.id) {
    const saved = localStorage.getItem(`${PIN_KEY_PREFIX}${restaurantRecord.id}`);
    if (saved && (/^\d{4}$/.test(saved) || saved === "__HASHED__")) return true;
  }
  return false;
}

export function extractOwnerLockPin(restaurantRecord?: any): string {
  if (restaurantRecord?.bg_image) {
    try {
      const parsed =
        typeof restaurantRecord.bg_image === "string"
          ? JSON.parse(restaurantRecord.bg_image)
          : restaurantRecord.bg_image;
      const ra = parsed?.roleAccess;
      if (ra?.ownerLockPinHash && ra?.ownerLockPinConfigured) {
        return "__HASHED__";
      }
      const pin = ra?.ownerLockPin;
      if (pin && /^\d{4}$/.test(String(pin))) {
        return String(pin);
      }
    } catch {}
  }
  if (typeof window !== "undefined" && restaurantRecord?.id) {
    const saved = localStorage.getItem(`${PIN_KEY_PREFIX}${restaurantRecord.id}`);
    if (saved && (/^\d{4}$/.test(saved) || saved === "__HASHED__")) return saved;
  }
  return "";
}

export function readAdminPinLocal(restId?: string | null): string {
  if (typeof window === "undefined" || !restId) return "";
  try {
    const saved = localStorage.getItem(`${PIN_KEY_PREFIX}${restId}`) || "";
    return /^\d{4}$/.test(saved) || saved === "__HASHED__" ? saved : "";
  } catch {
    return "";
  }
}

export function saveAdminPinLocal(restId: string, pin: string): void {
  if (typeof window === "undefined" || !restId) return;
  try {
    const clean = pin.trim();
    if (/^\d{4}$/.test(clean) || clean === "__HASHED__") {
      localStorage.setItem(`${PIN_KEY_PREFIX}${restId}`, clean);
    } else {
      localStorage.removeItem(`${PIN_KEY_PREFIX}${restId}`);
    }
    window.dispatchEvent(new CustomEvent(ADMIN_PIN_UPDATED_EVENT, { detail: { restaurantId: restId, pin: clean } }));
  } catch {}
}

export async function verifyAdminPinCloudOrLocal(
  restId: string,
  candidatePin: string
): Promise<{ valid: boolean; error?: string }> {
  const clean = candidatePin.trim();
  if (!/^\d{4}$/.test(clean)) return { valid: false, error: "Enter a 4-digit PIN." };

  if (typeof navigator === "undefined" || navigator.onLine) {
    try {
      const res = await fetch(getCloudApiUrl("/api/pos/admin-pin"), {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ restaurantId: restId, pin: clean }),
      });
      const json = await res.json().catch(() => ({}));
      if (res.ok && json?.valid) {
        return { valid: true };
      }
      if (res.status === 401 || res.status === 429) {
        return { valid: false, error: json?.error || "Incorrect Admin PIN." };
      }
    } catch {}
  }

  const local = readAdminPinLocal(restId);
  if (/^\d{4}$/.test(local) && local === clean) {
    return { valid: true };
  }
  return { valid: false, error: "Incorrect Admin PIN. Try again." };
}

export async function fetchAdminPinFromCloud(supabase: any, restId: string): Promise<string> {
  if (!restId) return "";
  const local = readAdminPinLocal(restId);
  try {
    const { data } = await supabase
      .from("restaurants")
      .select("id, bg_image")
      .eq("id", restId)
      .maybeSingle();
    const cloudPin = extractOwnerLockPin(data || { id: restId });
    if (cloudPin) {
      if (cloudPin !== "__HASHED__" || !local) {
        saveAdminPinLocal(restId, cloudPin);
      }
      return cloudPin;
    }
  } catch {}
  return local;
}

export async function saveAdminPinCloudAndLocal(
  supabase: any,
  restId: string,
  pin: string
): Promise<{ error: any | null }> {
  const clean = pin.trim();
  if (!/^\d{4}$/.test(clean)) {
    return { error: new Error("Admin PIN must be exactly 4 digits.") };
  }
  // Cache locally for offline unlock fallback; store ONLY hashed PIN in Supabase cloud
  saveAdminPinLocal(restId, clean);
  unlockAdminPinSession(restId);
  try {
    const res = await fetch(getCloudApiUrl("/api/pos/admin-pin"), {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ restaurantId: restId, pin: clean }),
    });
    if (res.ok) return { error: null };
  } catch {}

  const { error } = await patchRestaurantBgConfig(supabase, restId, {
    roleAccess: { ownerLockPin: clean, updatedAt: new Date().toISOString() },
  });
  return { error: error || null };
}

export function isAdminPinUnlocked(restId?: string | null): boolean {
  if (typeof window === "undefined" || !restId) return false;
  try {
    return sessionStorage.getItem(`${UNLOCKED_SESSION_PREFIX}${restId}`) === "1";
  } catch {
    return false;
  }
}

export function unlockAdminPinSession(restId?: string | null): void {
  if (typeof window === "undefined" || !restId) return;
  try {
    sessionStorage.setItem(`${UNLOCKED_SESSION_PREFIX}${restId}`, "1");
    window.dispatchEvent(new CustomEvent(ADMIN_PIN_UPDATED_EVENT, { detail: { restaurantId: restId, unlocked: true } }));
  } catch {}
}

export function lockAdminPinSession(restId?: string | null): void {
  if (typeof window === "undefined" || !restId) return;
  try {
    sessionStorage.removeItem(`${UNLOCKED_SESSION_PREFIX}${restId}`);
    window.dispatchEvent(new CustomEvent(ADMIN_PIN_UPDATED_EVENT, { detail: { restaurantId: restId, unlocked: false } }));
  } catch {}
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
  const clean = normalizeAppPathname(pathname);

  if (role === "CASHIER") {
    return (
      clean.startsWith("/dashboard/pos") ||
      clean.startsWith("/dashboard/kds") ||
      clean.startsWith("/dashboard/orders") ||
      clean === "/dashboard/preview-header"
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
  if (clean === "/dashboard") return false;
  return !managerBlockedPrefixes.some((p) => clean.startsWith(p));
}
