import { isTauriEnvironment } from "@/lib/thermalPrinterBridge";

export const APP_DEFAULT_PATH = "/dashboard/pos";
export const APP_ONBOARDING_PATH = "/dashboard";
export const WEBSITE_DEFAULT_PATH = "/admin";

const WEBSITE_ONLY_EXACT_PATHS = new Set([
  "/",
  "/signup",
  "/download",
  "/terms",
  "/privacy",
]);

const WEBSITE_ONLY_PREFIXES = ["/admin", "/founder"];

/**
 * Returns true when running inside the packaged desktop POS shell (Tauri)
 * or an installed standalone app window, separate from normal web browsers.
 */
export function isDesktopAppRuntime(): boolean {
  if (typeof window === "undefined") return false;
  if (isTauriEnvironment()) return true;
  if (window.location.protocol === "tauri:") return true;
  try {
    if (window.matchMedia && window.matchMedia("(display-mode: standalone)").matches) {
      return true;
    }
    if ((window.navigator as any).standalone === true) {
      return true;
    }
  } catch {}
  return false;
}

/**
 * Routes that belong exclusively to the public marketing website or Owner Web Admin
 * and must never be shown inside the Desktop POS App.
 */
export function isWebsiteOnlyPath(pathname: string): boolean {
  if (!pathname) return false;
  if (WEBSITE_ONLY_EXACT_PATHS.has(pathname)) return true;
  return WEBSITE_ONLY_PREFIXES.some(
    (prefix) => pathname === prefix || pathname.startsWith(`${prefix}/`)
  );
}
