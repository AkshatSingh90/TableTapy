import {
  calculateBillTaxes,
  calculateMixedBillTaxes,
  DEFAULT_TAX_SETTINGS,
  TaxSettings,
  BillTaxCalculation,
} from "./tax";
import { extractCatalogMeta } from "./menuCatalogMeta";
import {
  PromotionsConfig,
  sanitizePromotionsConfig,
  evaluateCouponDiscount,
  extractSessionCouponCodes,
  extractFlatBoosterTagFromOrders,
  isFreeRewardCartEntry,
} from "./promotionsEngine";

export type InvoicePaymentMethod = "UPI" | "CASH" | "CARD" | "SPLIT" | "NC";

export function resolveMerchantUpiId(sources: {
  taxUpiId?: string | null;
  configUpiId?: string | null;
  rowUpiId?: string | null;
  rowVpa?: string | null;
}): string {
  const candidates = [
    sources.taxUpiId,
    sources.configUpiId,
    sources.rowUpiId,
    sources.rowVpa,
  ];
  for (const raw of candidates) {
    const clean = String(raw || "").trim();
    if (clean && clean.includes("@") && clean.toLowerCase() !== "payments@tabletapy") {
      return clean;
    }
  }
  return "";
}

export interface UpiIntentBundle {
  standardUri: string;
  gpayIntentUri: string;
  phonepeIntentUri: string;
  paytmIntentUri: string;
}

export function buildUpiLinks(params: {
  vpa: string;
  merchantName: string;
  amount: number;
  tableNo: string;
  txRef: string;
  fallbackUrl?: string;
}): UpiIntentBundle {
  const { vpa, merchantName, amount, tableNo, txRef, fallbackUrl } = params;
  const cleanAmt = Math.max(0, Number(amount) || 0).toFixed(2).replace(/\.00$/, "");
  const note = `Table ${tableNo} Ref ${txRef}`;
  const query = [
    `pa=${encodeURIComponent(vpa.trim())}`,
    `pn=${encodeURIComponent((merchantName || "Restaurant").trim())}`,
    `am=${cleanAmt}`,
    `cu=INR`,
    `tr=${encodeURIComponent(txRef)}`,
    `tn=${encodeURIComponent(note)}`,
  ].join("&");

  const standardUri = `upi://pay?${query}`;
  const fallbackSuffix = fallbackUrl
    ? `;S.browser_fallback_url=${encodeURIComponent(fallbackUrl)}`
    : "";

  const makePackageIntent = (pkg: string) =>
    `intent://pay?${query}#Intent;scheme=upi;package=${pkg}${fallbackSuffix};end`;

  return {
    standardUri,
    gpayIntentUri: makePackageIntent("com.google.android.apps.nbu.paisa.user"),
    phonepeIntentUri: makePackageIntent("com.phonepe.app"),
    paytmIntentUri: makePackageIntent("net.one97.paytm"),
  };
}

export function extractDiscountFromNotes(orders: Array<{ note?: string | null }>): number {
  let total = 0;
  for (const ord of orders || []) {
    const note = String(ord?.note || "");
    if (!note) continue;
    const matches = note.matchAll(/Discount:\s*₹\s*([0-9]+(?:\.[0-9]+)?)/gi);
    for (const m of matches) {
      const val = parseFloat(m[1]);
      if (Number.isFinite(val) && val > 0) total += val;
    }
  }
  return Math.round(total * 100) / 100;
}

export function upsertDiscountTag(
  note: string | null | undefined,
  discountRupees: number,
  coinsSpent?: number
): string {
  const cleaned = String(note || "")
    .replace(/\[Discount:\s*₹\s*[0-9.]+\]/gi, " ")
    .replace(/\[CoinsRedeemed:\s*\d+\]/gi, " ")
    .replace(/\s+/g, " ")
    .trim();
  const parts = [cleaned];
  const rounded = Math.round((Number(discountRupees) || 0) * 100) / 100;
  if (rounded > 0) {
    parts.push(`[Discount: ₹${Number.isInteger(rounded) ? rounded.toFixed(0) : rounded.toFixed(2)}]`);
  }
  if (coinsSpent && coinsSpent > 0) {
    parts.push(`[CoinsRedeemed:${Math.floor(coinsSpent)}]`);
  }
  return parts.filter(Boolean).join(" ").trim();
}

export function extractGuestUtrFromNotes(orders: Array<{ note?: string | null }>): string {
  for (const ord of orders || []) {
    const note = String(ord?.note || "");
    const m = note.match(/\[GuestUTR:\s*([A-Za-z0-9]{4,20})\]/i);
    if (m && m[1]) return m[1].trim().toUpperCase();
  }
  return "";
}

export function upsertGuestUtrTag(note: string | null | undefined, utr?: string | null): string {
  const cleaned = String(note || "")
    .replace(/\[GuestUTR:[^\]]+\]/gi, " ")
    .replace(/\s+/g, " ")
    .trim();
  const cleanUtr = String(utr || "").replace(/[^A-Za-z0-9]/g, "").toUpperCase().slice(-12);
  return cleanUtr ? `${cleaned} [GuestUTR:${cleanUtr}]`.trim() : cleaned;
}

export function extractCoinsRedeemedFromNotes(orders: Array<{ note?: string | null; status?: string | null }>): number {
  let total = 0;
  for (const ord of orders || []) {
    if (String(ord?.status || "").toUpperCase() === "CANCELLED") continue;
    const note = String(ord?.note || "");
    if (!note) continue;
    const matches = note.matchAll(/\[CoinsRedeemed:\s*([0-9]+)\]/gi);
    for (const m of matches) {
      const val = parseInt(m[1], 10);
      if (Number.isFinite(val) && val > 0) total += val;
    }
  }
  return total;
}

export interface ComputeTablePayableOptions {
  promotionsConfig?: PromotionsConfig | null;
  menuItems?: any[];
  extraItems?: any[];
  isDineIn?: boolean;
  packagingAmount?: number;
}

function enrichTaxMetaFromMenu(
  raw: any,
  itemObj: any,
  menuLookup?: Map<string, any>
): { gstRate: number | null; hsnCode: string; isAlcohol: boolean } {
  let gstRate: number | null = raw?.gstRate ?? raw?.gst_rate ?? itemObj?.gstRate ?? itemObj?.gst_rate ?? null;
  let hsnCode: string = String(raw?.hsnCode ?? raw?.hsn_code ?? itemObj?.hsnCode ?? itemObj?.hsn_code ?? "").trim();
  let isAlcohol = Boolean(raw?.isAlcohol || itemObj?.isAlcohol);

  if (menuLookup && menuLookup.size > 0 && (gstRate === null || gstRate === undefined || !hsnCode)) {
    const idKey = String(itemObj?.id ?? raw?.dishId ?? raw?.id ?? "").trim().toLowerCase();
    const rawName = String(itemObj?.name ?? raw?.name ?? "").trim().toLowerCase();
    const strippedName = rawName.replace(/\s*\([^)]*\)\s*$/, "").trim();
    const matched = (idKey && menuLookup.get(`id:${idKey}`)) ||
      (rawName && menuLookup.get(`name:${rawName}`)) ||
      (strippedName && menuLookup.get(`name:${strippedName}`));

    if (matched) {
      const meta = extractCatalogMeta(matched).meta;
      if ((gstRate === null || gstRate === undefined) && meta.gstRate !== null && meta.gstRate !== undefined) {
        gstRate = meta.gstRate;
      }
      if (!hsnCode && meta.hsnCode) {
        hsnCode = meta.hsnCode;
      }
      if (!isAlcohol && matched.isAlcohol) {
        isAlcohol = true;
      }
    }
  }

  return {
    gstRate: gstRate !== null && gstRate !== undefined && !Number.isNaN(Number(gstRate)) ? Number(gstRate) : null,
    hsnCode: hsnCode || "996331",
    isAlcohol,
  };
}

export function computeTablePayableSummary(
  orders: Array<{
    total?: number | string | null;
    items_json?: any[];
    note?: string | null;
    status?: string | null;
  }>,
  taxSettings?: TaxSettings | null,
  overrideDiscountAmount?: number,
  options?: ComputeTablePayableOptions
): {
  subtotal: number;
  discountAmount: number;
  promoDiscount: number;
  boosterDiscount: number;
  promoCode: string;
  billCalc: BillTaxCalculation;
  grandTotal: number;
} {
  const active = (orders || []).filter((o) => String(o?.status || "").toUpperCase() !== "CANCELLED");
  const isDineIn = options?.isDineIn ?? true;
  const packagingAmount = Math.max(0, Number(options?.packagingAmount || 0));

  let menuLookup: Map<string, any> | undefined;
  if (Array.isArray(options?.menuItems) && options!.menuItems!.length > 0) {
    menuLookup = new Map<string, any>();
    for (const m of options!.menuItems!) {
      if (!m) continue;
      if (m.id) menuLookup.set(`id:${String(m.id).trim().toLowerCase()}`, m);
      if (m.name) menuLookup.set(`name:${String(m.name).trim().toLowerCase()}`, m);
    }
  }

  let itemsSubtotal = 0;
  let hasAnyItemEntries = false;
  const flatItems: Array<{
    name: string;
    quantity: number;
    unitPrice: number;
    gstRate?: number | null;
    hsnCode?: string;
    isAlcohol?: boolean;
  }> = [];

  const appendItemsList = (list: any[]) => {
    for (const raw of list) {
      if (!raw) continue;
      hasAnyItemEntries = true;
      if (raw?.isVoided || raw?.is_voided || raw?.voided) continue;
      const itemObj = raw?.item || raw;
      const qty = Math.max(1, Number(raw?.quantity || 1));
      const price = isFreeRewardCartEntry(raw)
        ? 0
        : Math.max(0, Number(raw?.price ?? itemObj?.basePrice ?? itemObj?.base_price ?? 0));
      itemsSubtotal += price * qty;
      const meta = enrichTaxMetaFromMenu(raw, itemObj, menuLookup);
      flatItems.push({
        name: String(itemObj?.name || raw?.name || "Item"),
        quantity: qty,
        unitPrice: price,
        gstRate: meta.gstRate,
        hsnCode: meta.hsnCode,
        isAlcohol: meta.isAlcohol,
      });
    }
  };

  for (const ord of active) {
    const list = Array.isArray(ord.items_json) ? ord.items_json : [];
    appendItemsList(list);
  }
  if (Array.isArray(options?.extraItems) && options!.extraItems!.length > 0) {
    appendItemsList(options!.extraItems!);
  }

  itemsSubtotal = Math.round(itemsSubtotal * 100) / 100;
  const orderSum = active.reduce((s, o) => s + (Number(o.total) || 0), 0);
  const subtotal = hasAnyItemEntries ? itemsSubtotal : orderSum;

  const explicitNoteDiscount = extractDiscountFromNotes(active);
  const uniquePromos = extractSessionCouponCodes(active);
  const promoCfg = options?.promotionsConfig ? sanitizePromotionsConfig(options.promotionsConfig) : null;

  let promoDiscount = 0;
  const promoCode = uniquePromos[0]?.code || "";
  if (uniquePromos.length > 0) {
    const primaryPromo = uniquePromos[0];
    if (promoCfg) {
      const matchedCoupon = promoCfg.coupons.find(
        (c) => c.code.toUpperCase() === primaryPromo.code.toUpperCase()
      );
      if (matchedCoupon) {
        const evalRes = evaluateCouponDiscount(matchedCoupon, subtotal);
        promoDiscount = evalRes.valid ? evalRes.discountAmount : 0;
      } else {
        promoDiscount = Math.min(subtotal, primaryPromo.discountAmount);
      }
    } else {
      promoDiscount = Math.min(subtotal, primaryPromo.discountAmount);
    }
  }

  let boosterDiscount = 0;
  if (promoCfg) {
    const isFreeItemBooster =
      promoCfg.cartBoosterType === "FREE_ITEM" && Boolean(promoCfg.cartBoosterFreeItemName);
    if (
      promoCfg.cartBoosterEnabled &&
      !isFreeItemBooster &&
      subtotal >= (promoCfg.cartBoosterMinSpend || 1000)
    ) {
      boosterDiscount = Math.min(subtotal, promoCfg.cartBoosterDiscount || 100);
    }
  } else {
    const tagBooster = extractFlatBoosterTagFromOrders(active);
    if (tagBooster > 0) {
      boosterDiscount = Math.min(subtotal, tagBooster);
    }
  }

  const autoPromoAndBooster = Math.min(subtotal, Math.round((promoDiscount + boosterDiscount) * 100) / 100);
  const resolvedDiscount =
    overrideDiscountAmount !== undefined
      ? overrideDiscountAmount
      : explicitNoteDiscount > 0
      ? explicitNoteDiscount
      : autoPromoAndBooster;
  const discountAmount = Math.min(subtotal, Math.max(0, Number(resolvedDiscount) || 0));

  const settings = taxSettings || DEFAULT_TAX_SETTINGS;
  const hasMixed = flatItems.some(
    (it) =>
      (it.gstRate !== null && it.gstRate !== undefined) ||
      (it.hsnCode && it.hsnCode !== "996331") ||
      Boolean(it.isAlcohol)
  );

  const billCalc =
    hasMixed && flatItems.length > 0
      ? calculateMixedBillTaxes({
          items: flatItems,
          discountAmount,
          packagingAmount,
          isDineIn,
          settings,
        })
      : calculateBillTaxes({
          subtotal,
          discountAmount,
          packagingAmount,
          isDineIn,
          settings,
        });

  return {
    subtotal,
    discountAmount,
    promoDiscount,
    boosterDiscount,
    promoCode,
    billCalc,
    grandTotal: billCalc.grandTotal,
  };
}

/**
 * Single-round total helper so POS, Captain App, and Customer QR store identical round totals.
 */
export function computeSingleRoundTotal(
  items: any[],
  taxSettings?: TaxSettings | null,
  options?: {
    discountAmount?: number;
    menuItems?: any[];
    isDineIn?: boolean;
    packagingAmount?: number;
  }
): number {
  return computeTablePayableSummary(
    [{ status: "PREPARING", items_json: items || [], total: 0 }],
    taxSettings,
    options?.discountAmount ?? 0,
    {
      menuItems: options?.menuItems,
      isDineIn: options?.isDineIn ?? true,
      packagingAmount: options?.packagingAmount ?? 0,
    }
  ).grandTotal;
}

export function classifyOrderTenderBreakdown(
  batch: Array<{
    payment_method?: string | null;
    payment_status?: string | null;
    note?: string | null;
    total?: number | string | null;
  }>,
  grandTotal: number
): {
  paymentMethod: InvoicePaymentMethod;
  upiAmount: number;
  cashAmount: number;
  cardAmount: number;
} {
  const rawMethods = batch.map((o) => String(o.payment_method || "").trim().toUpperCase());
  const joinedNotes = batch.map((o) => String(o.note || "")).join(" ");

  const isNc =
    rawMethods.some((m) => m === "NC" || m.includes("COMPLIMENTARY")) ||
    /\[COMPLIMENTARY_NC\]/i.test(joinedNotes) ||
    (grandTotal <= 0 && !rawMethods.some((m) => m === "UPI" || m === "CARD"));

  if (isNc) {
    return { paymentMethod: "NC", upiAmount: 0, cashAmount: 0, cardAmount: 0 };
  }

  const splitNoteMatch = joinedNotes.match(/\[Split:([^\]]+)\]/i);
  const splitMethodStr = rawMethods.find((m) => m.includes("SPLIT")) || "";
  if (splitNoteMatch || splitMethodStr) {
    const src = splitNoteMatch ? splitNoteMatch[1] : splitMethodStr;
    const cashM = src.match(/Cash\s*(?:₹|Rs\.?\s*)?([0-9]+(?:\.[0-9]+)?)/i);
    const upiM = src.match(/UPI\s*(?:₹|Rs\.?\s*)?([0-9]+(?:\.[0-9]+)?)/i);
    const cardM = src.match(/Card\s*(?:₹|Rs\.?\s*)?([0-9]+(?:\.[0-9]+)?)/i);

    let cashAmount = cashM ? parseFloat(cashM[1]) : 0;
    let upiAmount = upiM ? parseFloat(upiM[1]) : 0;
    let cardAmount = cardM ? parseFloat(cardM[1]) : 0;

    if (cashAmount + upiAmount + cardAmount === 0) {
      cashAmount = Math.round((grandTotal / 2) * 100) / 100;
      upiAmount = Math.round((grandTotal - cashAmount) * 100) / 100;
    }

    return { paymentMethod: "SPLIT", upiAmount, cashAmount, cardAmount };
  }

  const classifyExplicit = (o: {
    payment_method?: string | null;
    payment_status?: string | null;
    note?: string | null;
  }): "UPI" | "CARD" | "CASH" | null => {
    const val = String(o.payment_method || "").trim().toUpperCase();
    if (val.includes("UPI") || val.includes("QR")) return "UPI";
    if (val.includes("CARD") || val.includes("EDC")) return "CARD";
    if (val === "CASH" || val === "COUNTER") return "CASH";
    const ps = String(o.payment_status || "").trim().toUpperCase();
    if (ps === "UPI_VERIFICATION_PENDING" || /\[VerifiedUPI\]/i.test(String(o.note || ""))) {
      return "UPI";
    }
    return null;
  };

  const explicitTenders = Array.from(
    new Set(batch.map((o) => classifyExplicit(o)).filter((t): t is "UPI" | "CARD" | "CASH" => t !== null))
  );
  if (explicitTenders.length > 1) {
    let upiAmount = 0;
    let cashAmount = 0;
    let cardAmount = 0;
    const sumRaw = batch.reduce((s, o) => s + (Number(o.total) || 0), 0);
    for (const o of batch) {
      const t = classifyExplicit(o) || "CASH";
      const amt = sumRaw > 0 ? Number(o.total || 0) : 0;
      if (t === "UPI") upiAmount += amt;
      else if (t === "CARD") cardAmount += amt;
      else cashAmount += amt;
    }
    if (sumRaw > 0 && grandTotal > 0 && Math.abs(upiAmount + cashAmount + cardAmount - grandTotal) > 1) {
      const ratio = grandTotal / sumRaw;
      upiAmount = Math.round(upiAmount * ratio * 100) / 100;
      cardAmount = Math.round(cardAmount * ratio * 100) / 100;
      cashAmount = Math.max(0, Math.round((grandTotal - upiAmount - cardAmount) * 100) / 100);
    }
    return { paymentMethod: "SPLIT", upiAmount, cashAmount, cardAmount };
  }

  const single = explicitTenders[0] || "CASH";
  if (single === "UPI") {
    return { paymentMethod: "UPI", upiAmount: grandTotal, cashAmount: 0, cardAmount: 0 };
  }
  if (single === "CARD") {
    return { paymentMethod: "CARD", upiAmount: 0, cashAmount: 0, cardAmount: grandTotal };
  }
  return { paymentMethod: "CASH", upiAmount: 0, cashAmount: grandTotal, cardAmount: 0 };
}

/**
 * Reconciles settled multi-round `orders.total` values proportionally so their sum equals `targetGrandTotal`
 * with no negative round totals (keeps ledger reports and `invoices.grand_total` 100% aligned).
 */
export function allocateGrandTotalAcrossOrders<T extends { id?: string; total?: number | string | null; items_json?: any[] }>(
  orders: T[],
  targetGrandTotal: number
): Array<{ id: string; nextTotal: number }> {
  const valid = (orders || []).filter((o) => Boolean(o?.id));
  if (valid.length === 0) return [];
  const safeTarget = Math.max(0, Math.round(Number(targetGrandTotal) || 0));
  if (valid.length === 1) {
    return [{ id: String(valid[0].id), nextTotal: safeTarget }];
  }

  const weights = valid.map((o) => {
    const itemsSum = Array.isArray(o.items_json)
      ? o.items_json.reduce((s: number, it: any) => {
          if (it?.isVoided || it?.is_voided || it?.voided || isFreeRewardCartEntry(it)) return s;
          return s + Math.max(0, Number(it?.price ?? it?.item?.basePrice ?? 0)) * Math.max(1, Number(it?.quantity || 1));
        }, 0)
      : 0;
    return Math.max(0, itemsSum > 0 ? itemsSum : Number(o.total || 0));
  });
  const totalWeight = weights.reduce((s, w) => s + w, 0);

  let allocatedSum = 0;
  const results = valid.map((o, idx) => {
    if (idx === valid.length - 1) {
      return { id: String(o.id), nextTotal: Math.max(0, safeTarget - allocatedSum) };
    }
    const share =
      totalWeight > 0
        ? Math.round((safeTarget * weights[idx]) / totalWeight)
        : Math.round(safeTarget / valid.length);
    const bounded = Math.max(0, Math.min(safeTarget - allocatedSum, share));
    allocatedSum += bounded;
    return { id: String(o.id), nextTotal: bounded };
  });

  return results;
}
