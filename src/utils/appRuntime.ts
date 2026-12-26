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

export function normalizeAppPathname(pathname?: string | null): string {
  if (!pathname) return "/";
  return pathname.replace(/\/+$/, "") || "/";
}

/**
 * Routes that belong exclusively to the public marketing website or Owner Web Admin
 * and must never be shown inside the Desktop POS App.
 */
export function isWebsiteOnlyPath(pathname: string): boolean {
  if (!pathname) return false;
  const clean = normalizeAppPathname(pathname);
  if (WEBSITE_ONLY_EXACT_PATHS.has(clean)) return true;
  return WEBSITE_ONLY_PREFIXES.some(
    (prefix) => clean === prefix || clean.startsWith(`${prefix}/`)
  );
}

/**
 * Resolves cloud API routes (`/api/...`) against the live production origin when executing
 * inside a bundled offline Tauri shell (`tauri.localhost` / `tauri:`), while keeping same-origin
 * relative paths in browser web and local dev builds.
 */
export function getCloudApiUrl(path: string): string {
  const cleanPath = path.startsWith("/") ? path : `/${path}`;
  if (typeof window === "undefined") return cleanPath;
  const { protocol, hostname } = window.location;
  const isBundledTauriOrigin =
    protocol === "tauri:" || hostname === "tauri.localhost" || hostname.endsWith(".tauri.localhost");
  if (!isBundledTauriOrigin) return cleanPath;
  const cloudOrigin = (process.env.NEXT_PUBLIC_CLOUD_APP_ORIGIN || "https://www.tabletapy.online").replace(/\/+$/, "");
  return `${cloudOrigin}${cleanPath}`;
}
