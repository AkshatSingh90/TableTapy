import {
  calculateBillTaxes,
  calculateMixedBillTaxes,
  DEFAULT_TAX_SETTINGS,
  TaxSettings,
  BillTaxCalculation,
} from "./tax";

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

export function computeTablePayableSummary(
  orders: Array<{
    total?: number | string | null;
    items_json?: any[];
    note?: string | null;
    status?: string | null;
  }>,
  taxSettings?: TaxSettings | null,
  overrideDiscountAmount?: number
): {
  subtotal: number;
  discountAmount: number;
  billCalc: BillTaxCalculation;
  grandTotal: number;
} {
  const active = (orders || []).filter((o) => o.status !== "CANCELLED");
  let itemsSubtotal = 0;
  const flatItems: Array<{
    name: string;
    quantity: number;
    unitPrice: number;
    gstRate?: number | null;
    hsnCode?: string;
  }> = [];

  for (const ord of active) {
    const list = Array.isArray(ord.items_json) ? ord.items_json : [];
    for (const raw of list) {
      if (raw?.isVoided || raw?.is_voided || raw?.voided) continue;
      const itemObj = raw?.item || raw;
      const qty = Math.max(1, Number(raw?.quantity || 1));
      const price = Number(raw?.price ?? itemObj?.basePrice ?? itemObj?.base_price ?? 0);
      itemsSubtotal += price * qty;
      flatItems.push({
        name: String(itemObj?.name || raw?.name || "Item"),
        quantity: qty,
        unitPrice: price,
        gstRate: raw?.gstRate ?? itemObj?.gstRate ?? null,
        hsnCode: raw?.hsnCode ?? itemObj?.hsnCode ?? "996331",
      });
    }
  }

  const orderSum = active.reduce((s, o) => s + (Number(o.total) || 0), 0);
  const subtotal = itemsSubtotal > 0 ? itemsSubtotal : orderSum;
  const noteDiscount = extractDiscountFromNotes(active);
  const discountAmount = Math.min(
    subtotal,
    overrideDiscountAmount !== undefined ? overrideDiscountAmount : noteDiscount
  );

  const settings = taxSettings || DEFAULT_TAX_SETTINGS;
  const hasMixed = flatItems.some(
    (it) =>
      (it.gstRate !== null && it.gstRate !== undefined) ||
      (it.hsnCode && it.hsnCode !== "996331")
  );

  const billCalc =
    hasMixed && flatItems.length > 0
      ? calculateMixedBillTaxes({
          items: flatItems,
          discountAmount,
          isDineIn: true,
          settings,
        })
      : calculateBillTaxes({
          subtotal,
          discountAmount,
          isDineIn: true,
          settings,
        });

  return {
    subtotal,
    discountAmount,
    billCalc,
    grandTotal: billCalc.grandTotal,
  };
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
