export type BillingPopupTarget = "ADMIN" | "POS" | "BOTH";
export type BillingPopupSurface = "ADMIN" | "POS";

export function getBillingPopupTopic(restaurantId: string): string {
  return `billing_popup_${restaurantId}`;
}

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

export function buildLiveBillingPopupObject(params: {
  link: any;
  order: any;
  upiId: string;
  upiLink: string;
  target: BillingPopupTarget;
  lateWindowMinutes?: number;
}): LiveBillingPopup {
  const pushedAt = new Date().toISOString();
  const recoveryMs = (params.lateWindowMinutes || 35) * 60 * 1000;
  return {
    token: params.link.token,
    orderId: params.order.order_id,
    planId: params.link.plan_id,
    planLabel: params.link.plan_label,
    durationDays: Number(params.link.duration_days || 30),
    baseAmount: Number(params.order.base_amount),
    amount: Number(params.order.amount),
    upiId: params.upiId,
    upiLink: params.upiLink,
    plainQrValue: buildPlainUpiQrValue(params.upiId, "Tabletapy"),
    target: params.target,
    pushedAt,
    expiresAt: params.order.expires_at,
    recoveryUntil: new Date(Date.now() + recoveryMs).toISOString(),
  };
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
