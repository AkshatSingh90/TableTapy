/**
 * Client-side Multi-Terminal LAN Relay Helper
 *
 * Bridges POS Counter, KDS, and Captain tablets over:
 * 1. Same-origin / configured LAN Relay Host (`/api/lan-sync`) when ISP is down
 * 2. BroadcastChannel (`tabletapy_lan_channel`) for instant cross-tab / cross-window updates
 */

const LAN_HUB_URL_KEY = "tabletapy_lan_hub_url";
const LAN_CHANNEL_NAME = "tabletapy_lan_orders_v1";
const EMBEDDED_LAN_HUB_PORT = 3942;

function isTauriDesktop(): boolean {
  return typeof window !== "undefined" && Boolean((window as any).__TAURI_INTERNALS__);
}

export async function getTauriLanHubInfo(): Promise<{
  ok: boolean;
  port: number;
  lanIp: string;
  url: string;
} | null> {
  if (!isTauriDesktop()) return null;
  try {
    const { invoke } = await import("@tauri-apps/api/core");
    const raw = await invoke<string>("get_lan_hub_info");
    return JSON.parse(raw);
  } catch {
    return null;
  }
}

export function getLanHubUrl(): string {
  if (typeof window === "undefined") return "";
  try {
    return (localStorage.getItem(LAN_HUB_URL_KEY) || "").trim().replace(/\/+$/, "");
  } catch {
    return "";
  }
}

export function setLanHubUrl(url: string): void {
  if (typeof window === "undefined") return;
  try {
    const clean = (url || "").trim().replace(/\/+$/, "");
    if (!clean) {
      localStorage.removeItem(LAN_HUB_URL_KEY);
    } else {
      localStorage.setItem(LAN_HUB_URL_KEY, clean);
    }
  } catch {}
}

function getEndpoint(path: string): string | null {
  if (typeof window === "undefined") return null;
  const custom = getLanHubUrl();
  if (custom && /^https?:\/\//i.test(custom)) {
    return `${custom}${path}`;
  }
  // When running inside TableTapy Windows Tauri Desktop, use the embedded Rust LAN Hub directly
  if (isTauriDesktop()) {
    return `http://127.0.0.1:${EMBEDDED_LAN_HUB_PORT}${path}`;
  }
  const host = window.location.hostname;
  const isLocalHost =
    host === "localhost" ||
    host === "127.0.0.1" ||
    /^192\.168\./.test(host) ||
    /^10\./.test(host) ||
    /^172\.(1[6-9]|2\d|3[01])\./.test(host);

  return isLocalHost ? path : null;
}

const lastPushedSignature = new Map<string, string>();

export async function pushOrdersToLanRelay(restaurantId: string, orders: any[]): Promise<void> {
  if (!restaurantId || !orders || orders.length === 0) return;

  const signature = orders
    .map((o) => `${o.id}:${o.status}:${o.payment_status}:${o.total}:${(o.items_json || []).length}`)
    .sort()
    .join("|");
  if (lastPushedSignature.get(restaurantId) === signature) {
    return;
  }
  lastPushedSignature.set(restaurantId, signature);

  try {
    if (typeof BroadcastChannel !== "undefined") {
      const ch = new BroadcastChannel(LAN_CHANNEL_NAME);
      ch.postMessage({ type: "ORDERS_SYNC", restaurantId, orders, ts: Date.now() });
      ch.close();
    }
  } catch {}

  const endpoint = getEndpoint("/api/lan-sync");
  if (!endpoint) return;

  try {
    await fetch(endpoint, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ restaurantId, orders }),
      signal: AbortSignal.timeout(2000),
    });
  } catch {}
}

export async function pullOrdersFromLanRelay(restaurantId: string, sinceMs: number = 0): Promise<any[]> {
  if (!restaurantId) return [];
  const endpoint = getEndpoint(
    `/api/lan-sync?restaurantId=${encodeURIComponent(restaurantId)}&since=${sinceMs}`
  );
  if (!endpoint) return [];

  try {
    const res = await fetch(endpoint, { signal: AbortSignal.timeout(2000) });
    if (!res.ok) return [];
    const json = await res.json();
    return Array.isArray(json?.orders) ? json.orders : [];
  } catch {
    return [];
  }
}

export function subscribeLanOrderBroadcast(
  restaurantId: string,
  onOrders: (orders: any[]) => void
): () => void {
  if (typeof window === "undefined" || typeof BroadcastChannel === "undefined" || !restaurantId) {
    return () => {};
  }
  const ch = new BroadcastChannel(LAN_CHANNEL_NAME);
  ch.onmessage = (ev) => {
    const data = ev?.data;
    if (data?.type === "ORDERS_SYNC" && data.restaurantId === restaurantId && Array.isArray(data.orders)) {
      onOrders(data.orders);
    }
  };
  return () => ch.close();
}
