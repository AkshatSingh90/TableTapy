export interface LoyaltyMilestone {
  id: string;
  minSpend: number;
  coinsEarned: number;
}

export interface CartUpsellRule {
  id: string;
  menuItemId: string;
  menuItemName: string;
  originalPrice: number;
  offerPrice: number;
  tagline?: string;
  minCartSpend: number;
  active: boolean;
}

export interface PromoCoupon {
  id: string;
  code: string;
  discountType: "PERCENT" | "FLAT";
  discountValue: number;
  minSpend: number;
  maxDiscount: number; // 0 = no cap
  maxUses: number; // 0 = unlimited
  active: boolean;
  note?: string;
  createdAt?: string;
}

export interface PromotionsConfig {
  loyaltyEnabled: boolean;
  coinValueInRupees: number;
  milestones: LoyaltyMilestone[];
  minOrderToRedeem: number;
  maxCoinsPerOrder: number;
  // Comeback & Weekday Retention
  weekdayMultiplierEnabled: boolean;
  weekdayMultiplier: number; // e.g. 2 = 2x coins
  weekdayBonusDays: string[]; // ["Mon","Tue","Wed","Thu"]
  comebackBonusEnabled: boolean;
  comebackDaysWindow: number; // e.g. 7 days
  comebackBonusCoins: number; // e.g. 25 bonus coins
  // Threshold Booster (Flat ₹ Off OR Free Dish Unlock)
  cartBoosterEnabled: boolean;
  cartBoosterType: "FLAT_OFF" | "FREE_ITEM";
  cartBoosterMinSpend: number;
  cartBoosterDiscount: number;
  cartBoosterFreeItemId?: string;
  cartBoosterFreeItemName?: string;
  cartBoosterFreeItemValue?: number;
  // 1-Tap Cart Upsells
  upsellsEnabled: boolean;
  upsells: CartUpsellRule[];
  // Trackable Promo Codes
  couponsEnabled: boolean;
  coupons: PromoCoupon[];
}

export const DEFAULT_PROMOTIONS_CONFIG: PromotionsConfig = {
  loyaltyEnabled: true,
  coinValueInRupees: 1.0,
  milestones: [
    { id: "m-1", minSpend: 200, coinsEarned: 2 },
    { id: "m-2", minSpend: 400, coinsEarned: 6 },
    { id: "m-3", minSpend: 800, coinsEarned: 12 },
    { id: "m-4", minSpend: 1500, coinsEarned: 25 },
  ],
  minOrderToRedeem: 0,
  maxCoinsPerOrder: 100,
  weekdayMultiplierEnabled: false,
  weekdayMultiplier: 2,
  weekdayBonusDays: ["Mon", "Tue", "Wed", "Thu"],
  comebackBonusEnabled: false,
  comebackDaysWindow: 7,
  comebackBonusCoins: 20,
  cartBoosterEnabled: true,
  cartBoosterType: "FLAT_OFF",
  cartBoosterMinSpend: 1000,
  cartBoosterDiscount: 100,
  cartBoosterFreeItemId: "",
  cartBoosterFreeItemName: "",
  cartBoosterFreeItemValue: 0,
  upsellsEnabled: false,
  upsells: [],
  couponsEnabled: false,
  coupons: [],
};

export function sanitizePromotionsConfig(raw: any): PromotionsConfig {
  const safeMilestones: LoyaltyMilestone[] =
    Array.isArray(raw?.milestones) && raw.milestones.length > 0
      ? raw.milestones.map((m: any, idx: number) => ({
          id: String(m?.id || `m-${idx + 1}`),
          minSpend: Math.max(0, Number(m?.minSpend ?? 0)),
          coinsEarned: Math.max(0, Number(m?.coinsEarned ?? 0)),
        }))
      : DEFAULT_PROMOTIONS_CONFIG.milestones;

  const safeUpsells: CartUpsellRule[] = Array.isArray(raw?.upsells)
    ? raw.upsells
        .filter((u: any) => u && (u.menuItemId || u.menuItemName))
        .map((u: any, idx: number) => ({
          id: String(u.id || `up-${idx + 1}`),
          menuItemId: String(u.menuItemId || ""),
          menuItemName: String(u.menuItemName || "Special Add-on"),
          originalPrice: Math.max(0, Number(u.originalPrice ?? u.offerPrice ?? 0)),
          offerPrice: Math.max(0, Number(u.offerPrice ?? 0)),
          tagline: typeof u.tagline === "string" ? u.tagline : "",
          minCartSpend: Math.max(0, Number(u.minCartSpend ?? 0)),
          active: u.active !== false,
        }))
    : [];

  const safeCoupons: PromoCoupon[] = Array.isArray(raw?.coupons)
    ? raw.coupons
        .filter((c: any) => c && String(c.code || "").trim().length > 0)
        .map((c: any, idx: number) => ({
          id: String(c.id || `cp-${idx + 1}`),
          code: String(c.code).trim().toUpperCase().replace(/[^A-Z0-9_-]/g, ""),
          discountType: c.discountType === "FLAT" ? "FLAT" : "PERCENT",
          discountValue: Math.max(0, Number(c.discountValue ?? 0)),
          minSpend: Math.max(0, Number(c.minSpend ?? 0)),
          maxDiscount: Math.max(0, Number(c.maxDiscount ?? 0)),
          maxUses: Math.max(0, Number(c.maxUses ?? 0)),
          active: c.active !== false,
          note: typeof c.note === "string" ? c.note : "",
          createdAt: c.createdAt ? String(c.createdAt) : undefined,
        }))
    : [];

  return {
    loyaltyEnabled: raw?.loyaltyEnabled ?? DEFAULT_PROMOTIONS_CONFIG.loyaltyEnabled,
    coinValueInRupees: Math.max(0.1, Number(raw?.coinValueInRupees ?? DEFAULT_PROMOTIONS_CONFIG.coinValueInRupees)),
    milestones: safeMilestones,
    minOrderToRedeem: Math.max(0, Number(raw?.minOrderToRedeem ?? DEFAULT_PROMOTIONS_CONFIG.minOrderToRedeem)),
    maxCoinsPerOrder: Math.max(0, Number(raw?.maxCoinsPerOrder ?? DEFAULT_PROMOTIONS_CONFIG.maxCoinsPerOrder)),
    weekdayMultiplierEnabled: Boolean(raw?.weekdayMultiplierEnabled ?? false),
    weekdayMultiplier: Math.max(1, Number(raw?.weekdayMultiplier ?? 2)),
    weekdayBonusDays: Array.isArray(raw?.weekdayBonusDays)
      ? raw.weekdayBonusDays.map(String)
      : DEFAULT_PROMOTIONS_CONFIG.weekdayBonusDays,
    comebackBonusEnabled: Boolean(raw?.comebackBonusEnabled ?? false),
    comebackDaysWindow: Math.max(1, Number(raw?.comebackDaysWindow ?? 7)),
    comebackBonusCoins: Math.max(0, Number(raw?.comebackBonusCoins ?? 20)),
    cartBoosterEnabled: raw?.cartBoosterEnabled ?? DEFAULT_PROMOTIONS_CONFIG.cartBoosterEnabled,
    cartBoosterType: raw?.cartBoosterType === "FREE_ITEM" ? "FREE_ITEM" : "FLAT_OFF",
    cartBoosterMinSpend: Math.max(0, Number(raw?.cartBoosterMinSpend ?? 1000)),
    cartBoosterDiscount: Math.max(0, Number(raw?.cartBoosterDiscount ?? 100)),
    cartBoosterFreeItemId: raw?.cartBoosterFreeItemId ? String(raw.cartBoosterFreeItemId) : "",
    cartBoosterFreeItemName: raw?.cartBoosterFreeItemName ? String(raw.cartBoosterFreeItemName) : "",
    cartBoosterFreeItemValue: Math.max(0, Number(raw?.cartBoosterFreeItemValue ?? 0)),
    upsellsEnabled: Boolean(raw?.upsellsEnabled ?? safeUpsells.length > 0),
    upsells: safeUpsells,
    couponsEnabled: Boolean(raw?.couponsEnabled ?? safeCoupons.length > 0),
    coupons: safeCoupons,
  };
}

export function parsePromotionsFromBgImage(bgImage: any): PromotionsConfig {
  if (!bgImage) return DEFAULT_PROMOTIONS_CONFIG;
  try {
    const parsed = typeof bgImage === "string" ? JSON.parse(bgImage) : bgImage;
    if (parsed?.promotionsConfig) {
      return sanitizePromotionsConfig(parsed.promotionsConfig);
    }
  } catch {}
  return DEFAULT_PROMOTIONS_CONFIG;
}

export function evaluateCouponDiscount(
  coupon: PromoCoupon,
  subtotal: number,
  currentUsesCount = 0
): { valid: boolean; discountAmount: number; reason?: string } {
  if (!coupon.active) {
    return { valid: false, discountAmount: 0, reason: "This promo code is currently paused." };
  }
  if (coupon.maxUses > 0 && currentUsesCount >= coupon.maxUses) {
    return { valid: false, discountAmount: 0, reason: "This promo code has reached its usage limit." };
  }
  if (subtotal < coupon.minSpend) {
    return {
      valid: false,
      discountAmount: 0,
      reason: `Minimum bill of ₹${Math.round(coupon.minSpend)} required.`,
    };
  }
  let rawDiscount =
    coupon.discountType === "PERCENT"
      ? (subtotal * coupon.discountValue) / 100
      : coupon.discountValue;

  if (coupon.discountType === "PERCENT" && coupon.maxDiscount > 0) {
    rawDiscount = Math.min(rawDiscount, coupon.maxDiscount);
  }
  const discountAmount = Math.max(0, Math.min(subtotal, Math.round(rawDiscount)));
  return { valid: true, discountAmount };
}

export function evaluateCoinsEarned(
  subtotal: number,
  config: PromotionsConfig,
  options?: { isRecentComebackGuest?: boolean; date?: Date }
): { baseCoins: number; multiplierApplied: number; comebackCoins: number; totalCoins: number } {
  if (!config?.loyaltyEnabled || !config.milestones || config.milestones.length === 0) {
    return { baseCoins: 0, multiplierApplied: 1, comebackCoins: 0, totalCoins: 0 };
  }
  const sorted = [...config.milestones].sort((a, b) => b.minSpend - a.minSpend);
  const matched = sorted.find((m) => subtotal >= m.minSpend);
  const baseCoins = matched ? matched.coinsEarned || 0 : 0;

  const now = options?.date || new Date();
  const dayNames = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];
  const todayName = dayNames[now.getDay()];
  const multiplierApplied =
    config.weekdayMultiplierEnabled &&
    config.weekdayMultiplier > 1 &&
    (config.weekdayBonusDays || []).includes(todayName)
      ? config.weekdayMultiplier
      : 1;

  const multipliedCoins = Math.round(baseCoins * multiplierApplied);
  const comebackCoins =
    config.comebackBonusEnabled &&
    options?.isRecentComebackGuest &&
    subtotal > 0
      ? Math.max(0, config.comebackBonusCoins || 0)
      : 0;

  return {
    baseCoins,
    multiplierApplied,
    comebackCoins,
    totalCoins: multipliedCoins + comebackCoins,
  };
}

export function extractPromoTagFromNote(note?: string | null): { code: string; discountAmount: number } | null {
  if (!note) return null;
  const match = note.match(/\[PROMO:([A-Z0-9_-]+):-?₹?([0-9.]+)\]/i);
  if (!match) return null;
  return {
    code: match[1].toUpperCase(),
    discountAmount: Math.max(0, Number(match[2]) || 0),
  };
}

export function formatPromoTag(code: string, discountAmount: number): string {
  const clean = code.trim().toUpperCase().replace(/[^A-Z0-9_-]/g, "");
  return `[PROMO:${clean}:-₹${Math.round(Math.max(0, discountAmount))}]`;
}

export interface PromotionsAnalyticsSummary {
  totalPromoOrders: number;
  promoRevenueDriven: number;
  totalDiscountGiven: number;
  boosterOrdersCount: number;
  upsellOrdersCount: number;
  upsellRevenueDriven: number;
  couponStats: Record<string, { uses: number; revenue: number; discountGiven: number }>;
  upsellStats: Record<string, { orders: number; qty: number; revenue: number }>;
}

export function computePromotionsAnalytics(
  orders: Array<{
    total?: number;
    note?: string | null;
    status?: string;
    payment_status?: string;
    created_at?: string;
    items_json?: any[];
  }>,
  config: PromotionsConfig,
  windowDays: number | "ALL" = 30
): PromotionsAnalyticsSummary {
  const summary: PromotionsAnalyticsSummary = {
    totalPromoOrders: 0,
    promoRevenueDriven: 0,
    totalDiscountGiven: 0,
    boosterOrdersCount: 0,
    upsellOrdersCount: 0,
    upsellRevenueDriven: 0,
    couponStats: {},
    upsellStats: {},
  };

  for (const cp of config.coupons || []) {
    summary.couponStats[cp.code.toUpperCase()] = { uses: 0, revenue: 0, discountGiven: 0 };
  }
  for (const up of config.upsells || []) {
    summary.upsellStats[up.menuItemName.toLowerCase()] = { orders: 0, qty: 0, revenue: 0 };
  }

  const cutoffMs =
    windowDays === "ALL" ? 0 : Date.now() - windowDays * 24 * 60 * 60 * 1000;

  for (const ord of orders || []) {
    if (ord.status === "CANCELLED") continue;
    if (cutoffMs > 0 && ord.created_at) {
      const ts = new Date(ord.created_at).getTime();
      if (!Number.isNaN(ts) && ts < cutoffMs) continue;
    }

    const note = ord.note || "";
    const ordTotal = Number(ord.total || 0);
    let touchedPromo = false;

    const promoTag = extractPromoTagFromNote(note);
    if (promoTag) {
      touchedPromo = true;
      summary.totalDiscountGiven += promoTag.discountAmount;
      if (!summary.couponStats[promoTag.code]) {
        summary.couponStats[promoTag.code] = { uses: 0, revenue: 0, discountGiven: 0 };
      }
      summary.couponStats[promoTag.code].uses += 1;
      summary.couponStats[promoTag.code].revenue += ordTotal;
      summary.couponStats[promoTag.code].discountGiven += promoTag.discountAmount;
    }

    const hasBoosterTag =
      /\[FREE_REWARD:[^\]]+\]/i.test(note) ||
      /\[BOOSTER:[^\]]+\]/i.test(note);
    if (hasBoosterTag) {
      touchedPromo = true;
      summary.boosterOrdersCount += 1;
    }

    // Track explicit [UPSELL:Name] tags or upsell item lines
    const upsellMatches = note.match(/\[UPSELL:([^\]]+)\]/gi) || [];
    const itemsArr = Array.isArray(ord.items_json) ? ord.items_json : [];
    let orderHasUpsell = upsellMatches.length > 0;

    for (const item of itemsArr) {
      const itemName = String(item?.item?.name || item?.name || "").trim();
      const lower = itemName.toLowerCase();
      const isUpsellLine = Boolean(item?._isUpsell || item?.item?._isUpsell);
      const qty = Math.max(1, Number(item?.quantity || 1));
      const unitPrice = Number(item?.price ?? item?.item?.basePrice ?? 0);

      if (isUpsellLine || upsellMatches.some((t) => t.toLowerCase().includes(lower))) {
        orderHasUpsell = true;
        touchedPromo = true;
        const lineRev = unitPrice * qty;
        summary.upsellRevenueDriven += lineRev;
        if (lower) {
          if (!summary.upsellStats[lower]) {
            summary.upsellStats[lower] = { orders: 0, qty: 0, revenue: 0 };
          }
          summary.upsellStats[lower].orders += 1;
          summary.upsellStats[lower].qty += qty;
          summary.upsellStats[lower].revenue += lineRev;
        }
      }
    }

    if (orderHasUpsell) {
      summary.upsellOrdersCount += 1;
    }

    if (touchedPromo) {
      summary.totalPromoOrders += 1;
      summary.promoRevenueDriven += ordTotal;
    }
  }

  return summary;
}
