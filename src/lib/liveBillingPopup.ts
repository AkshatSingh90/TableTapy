export type BillingPopupTarget = "ADMIN" | "POS" | "BOTH";
export type BillingPopupSurface = "ADMIN" | "POS";

export interface LiveBillingPopup {
  token: string;
  orderId: string;
  planId: string;
  planLabel: string;
  durationDays: number;
  baseAmount: number;
  amount: number;
  upiId: string;
  upiLink: string;
  plainQrValue: string;
  target: BillingPopupTarget;
  pushedAt: string;
  expiresAt: string;
  recoveryUntil: string;
}

export function buildPlainUpiQrValue(upiId: string, merchantName = "Tabletapy"): string {
  const query = new URLSearchParams({
    pa: upiId.trim(),
    pn: merchantName.trim(),
    cu: "INR",
  }).toString();
  return `upi://pay?${query}`;
}

/**
 * Extracts an active or in-recovery `liveBillingPopup` from a `restaurants` row
 * when it targets the given UI surface (`ADMIN` or `POS`).
 */
export function extractLiveBillingPopup(
  restaurantRow: any,
  surface: BillingPopupSurface,
  nowMs: number = Date.now()
): LiveBillingPopup | null {
  if (!restaurantRow?.bg_image) return null;

  let parsed: any = null;
  try {
    parsed =
      typeof restaurantRow.bg_image === "string"
        ? JSON.parse(restaurantRow.bg_image)
        : restaurantRow.bg_image;
  } catch {
    return null;
  }

  const popup = parsed?.liveBillingPopup as LiveBillingPopup | null | undefined;
  if (!popup || !popup.orderId || !popup.token) return null;

  if (popup.target !== "BOTH" && popup.target !== surface) {
    return null;
  }

  const recoveryMs = new Date(popup.recoveryUntil || popup.expiresAt).getTime();
  if (Number.isFinite(recoveryMs) && nowMs > recoveryMs) {
    return null;
  }

  return popup;
}
