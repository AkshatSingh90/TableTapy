import { ShiftClosureRecord } from "@/components/ShiftCloseModal";
import { OrderAuditLogRow } from "@/utils/auditLogger";
import {
  calculateBillTaxes,
  calculateMixedBillTaxes,
  RestaurantConfig,
  TaxSlabBreakdown,
} from "@/utils/tax";
import { extractCatalogMeta, ItemCatalogMeta } from "@/utils/menuCatalogMeta";
import { AccountingInvoiceRecord } from "@/utils/accountingExport";
import {
  buildMonthlyGstr1Summary,
  Gstr1CreditNoteInput,
  Gstr1InvoiceInput,
  Gstr1SummaryResult,
} from "@/utils/gstr1Engine";
import { extractB2BFromOrder } from "@/utils/gstCompliance";
import { isFreeRewardCartEntry } from "@/utils/promotionsEngine";

export type TenderKind = "UPI" | "CASH" | "CARD";

export function classifyTender(pm?: string | null): TenderKind {
  const val = String(pm || "").toUpperCase();
  if (val.includes("UPI") || val.includes("QR")) return "UPI";
  if (val.includes("CARD") || val.includes("EDC")) return "CARD";
  return "CASH";
}

export function isTakeawayOrder(ord: any): boolean {
  const t = String(ord?.table_no || "").toLowerCase();
  const n = String(ord?.note || "").toLowerCase();
  return t.includes("takeaway") || t.includes("counter") || n.includes("takeaway");
}

export function parseOrderLineItems(
  ord: any,
  menuCategoryMap: Record<string, string> = {}
): Array<{ name: string; category: string; qty: number; unitPrice: number; revenue: number }> {
  return (ord?.items_json || [])
    .filter((it: any) => it && !(it?.isVoided || it?.is_voided || it?.voided))
    .map((it: any) => {
      const name = it?.item?.name || it?.name || "Dish";
      const qty = Math.max(1, Number(it?.quantity ?? 1));
      const unitPrice = isFreeRewardCartEntry(it)
        ? 0
        : Number(it?.price ?? it?.basePrice ?? it?.item?.basePrice ?? 0);
      const category =
        it?.item?.category || it?.category || menuCategoryMap[name.toLowerCase()] || "Uncategorized";
      return {
        name,
        category,
        qty,
        unitPrice,
        revenue: unitPrice * qty,
      };
    });
}

export function extractB2BInfo(ord: any): { gstin: string; company: string } {
  return extractB2BFromOrder(ord);
}

export interface InlineVoidItem {
  dish: string;
  amount: number;
  actor: string;
  stage: string;
  isRound?: boolean;
}

export function extractOrderStaffInfo(ord: any): {
  serverName: string | null;
  settledBy: string | null;
  source: "CAPTAIN" | "POS" | "QR";
  inlineVoids: InlineVoidItem[];
} {
  const note = String(ord?.note || "");
  let serverName: string | null = null;
  let settledBy: string | null = null;

  const srvMatch = note.match(/Server:\s*([^·|\n\[]+)/i);
  if (srvMatch) serverName = srvMatch[1].trim();
  else if (String(ord?.customer_name || "").startsWith("Captain:")) {
    serverName = String(ord.customer_name).replace("Captain:", "").trim();
  } else {
    const waterMatch = note.match(/Water served by\s+([^·|\n\[]+)/i);
    if (waterMatch) serverName = waterMatch[1].trim();
  }

  const settleMatch = note.match(/\[SettledBy:([^\]]+)\]/i);
  if (settleMatch) settledBy = settleMatch[1].trim();

  const source: "CAPTAIN" | "POS" | "QR" =
    note.includes("Server:") ||
    String(ord?.customer_name || "").startsWith("Captain:") ||
    note.includes("[SettledBy:") ||
    note.includes("[VOID_ITEM:") ||
    note.includes("[VOID_ROUND:")
      ? "CAPTAIN"
      : note.includes("[POS") || String(ord?.payment_method || "") === "COUNTER"
      ? "POS"
      : "QR";

  const inlineVoids: InlineVoidItem[] = [];
  const itemVoidRe = /\[VOID_ITEM:([^|\]]+)\|₹?([0-9.]+)\|([^|\]]+)\|([^\]]+)\]/g;
  let m: RegExpExecArray | null;
  while ((m = itemVoidRe.exec(note)) !== null) {
    inlineVoids.push({
      dish: m[1].trim(),
      amount: Number(m[2]) || 0,
      actor: m[3].trim(),
      stage: m[4].trim(),
      isRound: false,
    });
  }

  const roundVoidRe = /\[VOID_ROUND:([^|\]]+)\|₹?([0-9.]+)\|([^|\]]+)\|([^\]]+)\]/g;
  while ((m = roundVoidRe.exec(note)) !== null) {
    inlineVoids.push({
      dish: `Whole Round (${m[1].trim()})`,
      amount: Number(m[2]) || 0,
      actor: m[3].trim(),
      stage: m[4].trim(),
      isRound: true,
    });
  }

  return { serverName, settledBy, source, inlineVoids };
}

export function extractOrderDiscount(ord: any, matchedLogs: OrderAuditLogRow[] = []): number {
  const note = String(ord?.note || "");
  let noteDisc = 0;
  const noteMatch = note.match(/\[Discount:\s*₹?\s*([0-9]+(?:\.[0-9]+)?)\]/i);
  if (noteMatch) noteDisc = Number(noteMatch[1]) || 0;

  const colDisc = Number(ord?.discount_amount ?? ord?.discount ?? 0) || 0;
  const logDisc = matchedLogs
    .filter((l) => l.eventType === "DISCOUNT_APPLIED")
    .reduce((s, l) => s + Number(l.amount || 0), 0);

  return Math.max(noteDisc, colDisc, logDisc);
}

export interface BillRiskFlag {
  code: "MULTI_REPRINT" | "ITEM_VOID" | "HIGH_DISCOUNT" | "LARGE_BILL";
  label: string;
  severity: "high" | "medium";
}

export interface BillIntelligence {
  isFlagged: boolean;
  flags: BillRiskFlag[];
  reprintCount: number;
  voidAmount: number;
  removedQty: number;
  discountAmount: number;
  auditEvents: OrderAuditLogRow[];
  estimatedCost: number | null;
  grossMarginPct: number | null;
  b2b: { gstin: string; company: string };
  serverName: string | null;
  settledBy: string | null;
  source: "CAPTAIN" | "POS" | "QR";
  inlineVoids: InlineVoidItem[];
}

export function evaluateOrdersIntelligence(
  paidOrders: any[],
  auditLogs: OrderAuditLogRow[],
  itemCostMap: Record<string, number>
): Record<string, BillIntelligence> {
  const result: Record<string, BillIntelligence> = {};

  paidOrders.forEach((ord) => {
    const ordTime = new Date(ord.created_at).getTime();
    const matchedLogs = auditLogs.filter((log) => {
      if (log.orderId && log.orderId === ord.id) return true;
      if (!log.orderId && log.tableNo && ord.table_no && log.tableNo === ord.table_no) {
        const logTime = new Date(log.created_at).getTime();
        return Math.abs(logTime - ordTime) <= 45 * 60 * 1000;
      }
      return false;
    });

    const staffInfo = extractOrderStaffInfo(ord);

    let reprintCount = 0;
    let voidAmount = 0;
    let removedQty = 0;

    matchedLogs.forEach((log) => {
      if (log.eventType === "BILL_REPRINTED") reprintCount += 1;
      if (log.eventType === "ITEM_CANCELLED" || log.eventType === "ORDER_CANCELLED") {
        voidAmount += Number(log.amount || 0);
        removedQty += Math.max(1, Number(log.quantity || 1));
      }
    });

    // Include inline note void markers if audit log row wasn't captured
    if (voidAmount === 0 && staffInfo.inlineVoids.length > 0) {
      staffInfo.inlineVoids.forEach((iv) => {
        voidAmount += iv.amount;
        removedQty += 1;
      });
    }

    const discountAmount = extractOrderDiscount(ord, matchedLogs);
    const total = Number(ord.total || 0);
    const flags: BillRiskFlag[] = [];

    if (reprintCount >= 2) {
      flags.push({ code: "MULTI_REPRINT", label: `${reprintCount}x Reprints`, severity: "high" });
    }
    if (voidAmount > 0 || removedQty > 0) {
      flags.push({
        code: "ITEM_VOID",
        label: `${removedQty} Dish Void (₹${Math.round(voidAmount)})`,
        severity: "high",
      });
    }
    if (discountAmount > 0 && (discountAmount > total * 0.1 || discountAmount >= 100)) {
      flags.push({
        code: "HIGH_DISCOUNT",
        label: `Discount ₹${Math.round(discountAmount)}`,
        severity: "medium",
      });
    }

    // Optional food cost & gross margin calculation if owner has configured item costs
    const lines = parseOrderLineItems(ord);
    let costSum = 0;
    let costCoverageRev = 0;
    lines.forEach((line) => {
      const c = itemCostMap[line.name.toLowerCase()];
      if (typeof c === "number" && c > 0) {
        costSum += c * line.qty;
        costCoverageRev += line.revenue;
      }
    });

    const hasEnoughCost = costCoverageRev > 0 && total > 0;
    const estimatedCost = hasEnoughCost ? Math.round(costSum) : null;
    const grossMarginPct =
      hasEnoughCost && costCoverageRev > costSum
        ? Math.round(((costCoverageRev - costSum) / costCoverageRev) * 100)
        : null;

    result[ord.id] = {
      isFlagged: flags.length > 0,
      flags,
      reprintCount,
      voidAmount,
      removedQty,
      discountAmount,
      auditEvents: matchedLogs,
      estimatedCost,
      grossMarginPct,
      b2b: extractB2BInfo(ord),
      serverName: staffInfo.serverName,
      settledBy: staffInfo.settledBy,
      source: staffInfo.source,
      inlineVoids: staffInfo.inlineVoids,
    };
  });

  return result;
}

export type MatrixQuadrant = "STAR" | "CASH_COW" | "HIDDEN_GEM" | "DEAD_WEIGHT";

export interface MatrixDish {
  name: string;
  category: string;
  qty: number;
  revenue: number;
  avgPrice: number;
  unitCost: number | null;
  contribution: number;
  quadrant: MatrixQuadrant;
  actionTip: string;
}

export function classifyMenuMatrix(
  itemRows: Array<{ name: string; category: string; qty: number; revenue: number }>,
  itemCostMap: Record<string, number>
): {
  hasCostData: boolean;
  dishes: MatrixDish[];
  quadrants: Record<MatrixQuadrant, MatrixDish[]>;
} {
  const hasCostData = itemRows.some((r) => (itemCostMap[r.name.toLowerCase()] || 0) > 0);

  if (itemRows.length === 0) {
    return {
      hasCostData,
      dishes: [],
      quadrants: { STAR: [], CASH_COW: [], HIDDEN_GEM: [], DEAD_WEIGHT: [] },
    };
  }

  const enriched = itemRows.map((it) => {
    const avgPrice = it.qty > 0 ? it.revenue / it.qty : 0;
    const rawCost = itemCostMap[it.name.toLowerCase()];
    const unitCost = typeof rawCost === "number" && rawCost > 0 ? rawCost : null;
    const contribution =
      hasCostData && unitCost !== null ? Math.max(0, (avgPrice - unitCost) * it.qty) : it.revenue;
    return { ...it, avgPrice, unitCost, contribution };
  });

  const sortedQty = [...enriched].sort((a, b) => a.qty - b.qty);
  const sortedContrib = [...enriched].sort((a, b) => a.contribution - b.contribution);
  const medianQty = sortedQty[Math.floor(sortedQty.length / 2)].qty;
  const medianContrib = sortedContrib[Math.floor(sortedContrib.length / 2)].contribution;

  const quadrants: Record<MatrixQuadrant, MatrixDish[]> = {
    STAR: [],
    CASH_COW: [],
    HIDDEN_GEM: [],
    DEAD_WEIGHT: [],
  };

  const dishes: MatrixDish[] = enriched.map((d) => {
    const highPop = d.qty >= medianQty;
    const highValue = d.contribution >= medianContrib;

    let quadrant: MatrixQuadrant = "DEAD_WEIGHT";
    let actionTip = "Low traction — consider bundling or trimming from prep.";

    if (highPop && highValue) {
      quadrant = "STAR";
      actionTip = "Flagship winner — keep stock locked & never discount heavily.";
    } else if (highPop && !highValue) {
      quadrant = "CASH_COW";
      const bumpGain = Math.round(d.qty * 15);
      actionTip = `Popular staple — testing +₹15 adds ~₹${bumpGain.toLocaleString("en-IN")} over this period.`;
    } else if (!highPop && highValue) {
      quadrant = "HIDDEN_GEM";
      actionTip = "High ticket value but low volume — feature at top of QR Menu & captain upsell.";
    }

    const row: MatrixDish = { ...d, quadrant, actionTip };
    quadrants[quadrant].push(row);
    return row;
  });

  (Object.keys(quadrants) as MatrixQuadrant[]).forEach((q) => {
    quadrants[q].sort((a, b) => b.contribution - a.contribution);
  });

  return { hasCostData, dishes, quadrants };
}

export interface DaypartSummary {
  key: "MORNING" | "LUNCH" | "EVENING" | "DINNER";
  label: string;
  windowLabel: string;
  bills: number;
  revenue: number;
  sharePct: number;
}

export function buildDaypartBreakdown(paidOrders: any[]): DaypartSummary[] {
  const buckets: Array<Omit<DaypartSummary, "sharePct">> = [
    { key: "MORNING", label: "Breakfast / Morning", windowLabel: "Before 12 PM", bills: 0, revenue: 0 },
    { key: "LUNCH", label: "Lunch Rush", windowLabel: "12 PM – 4 PM", bills: 0, revenue: 0 },
    { key: "EVENING", label: "Snacks / High Tea", windowLabel: "4 PM – 7 PM", bills: 0, revenue: 0 },
    { key: "DINNER", label: "Dinner Rush", windowLabel: "7 PM Onwards", bills: 0, revenue: 0 },
  ];

  let total = 0;
  paidOrders.forEach((o) => {
    const hr = new Date(o.created_at).getHours();
    const amt = Number(o.total || 0);
    total += amt;
    const idx = hr < 12 ? 0 : hr < 16 ? 1 : hr < 19 ? 2 : 3;
    buckets[idx].bills += 1;
    buckets[idx].revenue += amt;
  });

  return buckets.map((b) => ({
    ...b,
    sharePct: total > 0 ? Math.round((b.revenue / total) * 100) : 0,
  }));
}

export interface GuestAndOrderQualityStats {
  totalItemsSold: number;
  avgItemsPerBill: number;
  phoneCapturePct: number;
  repeatBillsCount: number;
  repeatRevenuePct: number;
  uniqueGuestsCount: number;
}

export function buildGuestQualityStats(paidOrders: any[]): GuestAndOrderQualityStats {
  if (paidOrders.length === 0) {
    return {
      totalItemsSold: 0,
      avgItemsPerBill: 0,
      phoneCapturePct: 0,
      repeatBillsCount: 0,
      repeatRevenuePct: 0,
      uniqueGuestsCount: 0,
    };
  }

  let totalItemsSold = 0;
  let phoneBills = 0;
  let totalRevenue = 0;
  const phoneVisitCounts = new Map<string, { count: number; rev: number }>();

  paidOrders.forEach((o) => {
    const qty = (o.items_json || []).reduce((s: number, it: any) => s + Math.max(1, Number(it?.quantity ?? 1)), 0);
    totalItemsSold += qty;

    const amt = Number(o.total || 0);
    totalRevenue += amt;

    const cleanPhone = String(o.customer_phone || "").replace(/\D/g, "").slice(-10);
    if (cleanPhone.length >= 10) {
      phoneBills += 1;
      const cur = phoneVisitCounts.get(cleanPhone) || { count: 0, rev: 0 };
      cur.count += 1;
      cur.rev += amt;
      phoneVisitCounts.set(cleanPhone, cur);
    }
  });

  let repeatBillsCount = 0;
  let repeatRevenue = 0;
  phoneVisitCounts.forEach((v) => {
    if (v.count >= 2) {
      repeatBillsCount += v.count;
      repeatRevenue += v.rev;
    }
  });

  return {
    totalItemsSold,
    avgItemsPerBill: Math.round((totalItemsSold / paidOrders.length) * 10) / 10,
    phoneCapturePct: Math.round((phoneBills / paidOrders.length) * 100),
    repeatBillsCount,
    repeatRevenuePct: totalRevenue > 0 ? Math.round((repeatRevenue / totalRevenue) * 100) : 0,
    uniqueGuestsCount: phoneVisitCounts.size,
  };
}

export interface HourlyHeatmapData {
  dayLabels: string[];
  hours: number[];
  cells: Record<string, { revenue: number; bills: number }>;
  maxRevenue: number;
  peakSlot: { dayLabel: string; hourLabel: string; revenue: number; bills: number } | null;
}

const WEEKDAY_LABELS = ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"];

export function formatHourLabel(hour24: number): string {
  if (hour24 === 0) return "12a";
  if (hour24 < 12) return `${hour24}a`;
  if (hour24 === 12) return "12p";
  return `${hour24 - 12}p`;
}

export function buildHourlyHeatmap(paidOrders: any[]): HourlyHeatmapData {
  const cells: Record<string, { revenue: number; bills: number }> = {};
  let minHour = 10;
  let maxHour = 23;
  let maxRevenue = 0;
  let peakSlot: HourlyHeatmapData["peakSlot"] = null;

  paidOrders.forEach((o) => {
    const d = new Date(o.created_at);
    const jsDay = d.getDay(); // 0=Sun..6=Sat
    const dayIdx = jsDay === 0 ? 6 : jsDay - 1; // 0=Mon..6=Sun
    const hr = d.getHours();
    if (hr < minHour) minHour = hr;
    if (hr > maxHour) maxHour = hr;

    const key = `${dayIdx}_${hr}`;
    if (!cells[key]) cells[key] = { revenue: 0, bills: 0 };
    cells[key].revenue += Number(o.total || 0);
    cells[key].bills += 1;

    if (cells[key].revenue > maxRevenue) {
      maxRevenue = cells[key].revenue;
      peakSlot = {
        dayLabel: WEEKDAY_LABELS[dayIdx],
        hourLabel: formatHourLabel(hr),
        revenue: cells[key].revenue,
        bills: cells[key].bills,
      };
    }
  });

  const hours: number[] = [];
  for (let h = minHour; h <= maxHour; h++) hours.push(h);

  return { dayLabels: WEEKDAY_LABELS, hours, cells, maxRevenue, peakSlot };
}

export interface StaffTrustRow {
  name: string;
  shiftsClosed: number;
  cashVariance: number;
  voidCount: number;
  voidAmount: number;
  reprintCount: number;
  discountAmount: number;
  status: "NORMAL" | "REVIEW";
}

export function buildStaffScorecard(
  shifts: ShiftClosureRecord[],
  auditLogs: OrderAuditLogRow[]
): StaffTrustRow[] {
  const map = new Map<string, StaffTrustRow>();

  const ensure = (rawName?: string | null) => {
    const clean = (rawName || "Counter Staff").trim() || "Counter Staff";
    if (!map.has(clean)) {
      map.set(clean, {
        name: clean,
        shiftsClosed: 0,
        cashVariance: 0,
        voidCount: 0,
        voidAmount: 0,
        reprintCount: 0,
        discountAmount: 0,
        status: "NORMAL",
      });
    }
    return map.get(clean)!;
  };

  shifts.forEach((s) => {
    const row = ensure(s.closed_by);
    row.shiftsClosed += 1;
    row.cashVariance += Number(s.variance || 0);
  });

  auditLogs.forEach((l) => {
    const row = ensure(l.actorName);
    if (l.eventType === "ITEM_CANCELLED" || l.eventType === "ORDER_CANCELLED") {
      row.voidCount += 1;
      row.voidAmount += Number(l.amount || 0);
    } else if (l.eventType === "BILL_REPRINTED") {
      row.reprintCount += 1;
    } else if (l.eventType === "DISCOUNT_APPLIED") {
      row.discountAmount += Number(l.amount || 0);
    }
  });

  return Array.from(map.values())
    .map((r) => ({
      ...r,
      status: (Math.abs(r.cashVariance) >= 200 || r.voidCount >= 3 || r.reprintCount >= 4
        ? "REVIEW"
        : "NORMAL") as StaffTrustRow["status"],
    }))
    .sort((a, b) => (a.status === "REVIEW" ? -1 : 1) - (b.status === "REVIEW" ? -1 : 1) || b.voidAmount - a.voidAmount);
}

export interface MorningBrief {
  headline: string;
  deltaPct: number | null;
  baselineAvg: number;
  weekdayName: string;
  flaggedCount: number;
  flaggedAmount: number;
  topDish: string | null;
  whatsappDigest: string;
}

export function computeOwnerBrief(params: {
  restaurantName: string;
  preset: string;
  paidOrders: any[];
  baselineOrders: any[];
  billIntel: Record<string, BillIntelligence>;
  itemRows: Array<{ name: string; qty: number; revenue: number }>;
  totalPaid: number;
  upiTotal: number;
  cashTotal: number;
  voidedTotal: number;
}): MorningBrief {
  const {
    restaurantName,
    preset,
    paidOrders,
    baselineOrders,
    billIntel,
    itemRows,
    totalPaid,
    upiTotal,
    cashTotal,
    voidedTotal,
  } = params;

  const weekdayName = new Date().toLocaleDateString("en-IN", { weekday: "long" });
  const now = new Date();
  const cutoffMinutes = now.getHours() * 60 + now.getMinutes();

  const presetUpper = preset.toUpperCase();
  const isTodayPreset = presetUpper.startsWith("TODAY");

  // Group baseline orders into distinct matching dates (for fair same-weekday pace comparison)
  const dayBuckets = new Map<string, number>();
  baselineOrders.forEach((o) => {
    const dt = new Date(o.created_at);
    if (isTodayPreset) {
      const mins = dt.getHours() * 60 + dt.getMinutes();
      if (mins > cutoffMinutes) return; // Match same time-of-day pace
    }
    const key = `${dt.getFullYear()}-${dt.getMonth() + 1}-${dt.getDate()}`;
    dayBuckets.set(key, (dayBuckets.get(key) || 0) + Number(o.total || 0));
  });

  const bucketVals = Array.from(dayBuckets.values());
  const baselineAvg = bucketVals.length > 0 ? bucketVals.reduce((s, v) => s + v, 0) / bucketVals.length : 0;
  const isTodayOrYesterday = isTodayPreset || presetUpper.startsWith("YESTERDAY");
  const deltaPct =
    isTodayOrYesterday && baselineAvg > 0
      ? Math.round(((totalPaid - baselineAvg) / baselineAvg) * 100)
      : null;

  let flaggedCount = 0;
  let flaggedAmount = 0;
  paidOrders.forEach((o) => {
    if (billIntel[o.id]?.isFlagged) {
      flaggedCount += 1;
      flaggedAmount += Number(o.total || 0);
    }
  });

  const topDish = itemRows.length > 0 ? `${itemRows[0].name} (${itemRows[0].qty})` : null;

  const pacePart =
    deltaPct !== null
      ? `${deltaPct >= 0 ? "+" : ""}${deltaPct}% vs recent ${weekdayName}s`
      : `${paidOrders.length} settled bills`;

  const headline = `₹${Math.round(totalPaid).toLocaleString("en-IN")} (${pacePart})${
    topDish ? ` · Top dish: ${topDish}` : ""
  }${flaggedCount > 0 ? ` · ${flaggedCount} flagged bill${flaggedCount > 1 ? "s" : ""}` : ""}`;

  const whatsappDigest = [
    `*${restaurantName || "TableTapy"} — Owner Pulse (${preset})*`,
    `Sales: ₹${Math.round(totalPaid).toLocaleString("en-IN")} (${pacePart})`,
    `UPI: ₹${Math.round(upiTotal).toLocaleString("en-IN")} | Cash: ₹${Math.round(cashTotal).toLocaleString("en-IN")}`,
    topDish ? `Top Seller: ${topDish}` : null,
    voidedTotal > 0 ? `Cancelled/Voided: ₹${Math.round(voidedTotal).toLocaleString("en-IN")}` : "Clean shift: ₹0 cancelled",
    flaggedCount > 0 ? `Alert: ${flaggedCount} flagged bill(s) need review in Admin` : null,
  ]
    .filter(Boolean)
    .join("\n");

  return {
    headline,
    deltaPct,
    baselineAvg,
    weekdayName,
    flaggedCount,
    flaggedAmount,
    topDish,
    whatsappDigest,
  };
}

function resolveOrderTaxAndItems(
  o: any,
  restConfig: RestaurantConfig,
  menuMetaMap: Record<string, ItemCatalogMeta> = {}
) {
  const takeaway = isTakeawayOrder(o);
  const itemsList = (Array.isArray(o.items_json) ? o.items_json : []).filter(
    (it: any) => it && !(it?.isVoided || it?.is_voided || it?.voided)
  );
  const lineItems = itemsList.map((it: any) => {
    const raw = it?.item || it;
    const name = String(raw?.name || it?.name || "Menu Item");
    const unitPrice = isFreeRewardCartEntry(it)
      ? 0
      : Number(it?.price ?? it?.basePrice ?? raw?.basePrice ?? 0);
    const count = Math.max(1, Number(it?.quantity ?? 1));
    const catMeta = menuMetaMap[name.toLowerCase().trim()];
    const hsnCode = String(raw?.hsnCode ?? it?.hsnCode ?? catMeta?.hsnCode ?? "996331").trim() || "996331";
    const gstRate =
      raw?.gstRate !== undefined && raw?.gstRate !== null
        ? Number(raw.gstRate)
        : it?.gstRate !== undefined && it?.gstRate !== null
          ? Number(it.gstRate)
          : catMeta?.gstRate ?? null;
    return {
      name,
      hsnCode,
      gstRate,
      count,
      unitPrice,
      totalPrice: unitPrice * count,
    };
  });

  const ordSub = lineItems.reduce((s: number, it: { totalPrice: number }) => s + it.totalPrice, 0);
  const discountAmount = extractOrderDiscount(o);
  const hasCustomSlabs = lineItems.some(
    (it: { gstRate: number | null; hsnCode: string }) =>
      (it.gstRate !== null && it.gstRate !== undefined) ||
      (it.hsnCode && it.hsnCode !== "996331")
  );
  const mixedCalc =
    hasCustomSlabs && lineItems.length > 0
      ? calculateMixedBillTaxes({
          items: lineItems.map((it: { name: string; count: number; unitPrice: number; gstRate: number | null; hsnCode: string }) => ({
            name: it.name,
            quantity: it.count,
            unitPrice: it.unitPrice,
            gstRate: it.gstRate,
            hsnCode: it.hsnCode,
          })),
          discountAmount,
          isDineIn: !takeaway,
          settings: restConfig.taxSettings,
        })
      : null;

  const baseCalc =
    mixedCalc ||
    calculateBillTaxes({
      subtotal: ordSub > 0 ? ordSub : Number(o.total || 0),
      discountAmount,
      isDineIn: !takeaway,
      settings: restConfig.taxSettings,
    });

  const slabs: TaxSlabBreakdown[] | undefined = mixedCalc?.slabs;
  const taxRate = Number((baseCalc.effectiveCgstRate + baseCalc.effectiveSgstRate).toFixed(2));
  return { lineItems, taxCalc: baseCalc, slabs, taxRate, discountAmount };
}

export function buildAccountingRecordsFromOrders(
  paidOrders: any[],
  restConfig: RestaurantConfig,
  menuMetaMap: Record<string, ItemCatalogMeta> = {},
  creditNotes: any[] = []
): AccountingInvoiceRecord[] {
  const invRecords: AccountingInvoiceRecord[] = paidOrders.map((o, i) => {
    const b2b = extractB2BInfo(o);
    const { lineItems, taxCalc } = resolveOrderTaxAndItems(o, restConfig, menuMetaMap);
    const grand = Number(o.total || 0) || taxCalc.grandTotal;
    return {
      invoiceNumber: `TT-${String(o.id).slice(0, 6).toUpperCase()}-${i + 1}`,
      dateIso: o.created_at,
      customerName: o.customer_name || "Guest",
      buyerGstin: b2b.gstin || "",
      hsnCode: lineItems[0]?.hsnCode || "996331",
      paymentMethod: classifyTender(o.payment_method),
      subtotal: taxCalc.subtotal,
      discountAmount: taxCalc.discountAmount,
      taxableAmount: taxCalc.taxableAmount,
      cgstAmount: taxCalc.cgstAmount,
      sgstAmount: taxCalc.sgstAmount,
      roundOff: taxCalc.roundOff,
      grandTotal: grand,
    };
  });

  const cnRecords: AccountingInvoiceRecord[] = (creditNotes || []).map((cn) => ({
    invoiceNumber: cn.credit_note_number || "CN",
    dateIso: cn.created_at,
    customerName: "Refund / Credit Note",
    buyerGstin: cn.buyer_gstin || "",
    hsnCode: "996331",
    paymentMethod: cn.refund_method || "UPI",
    subtotal: Number(cn.refund_total || 0),
    discountAmount: 0,
    taxableAmount: Number(cn.refund_taxable || 0),
    cgstAmount: Number(cn.refund_cgst || 0),
    sgstAmount: Number(cn.refund_sgst || 0),
    roundOff: 0,
    grandTotal: Number(cn.refund_total || 0),
    isCreditNote: true,
    reason: cn.reason,
  }));

  return [...invRecords, ...cnRecords];
}

export function buildCaFilingPackRows(
  paidOrders: any[],
  restConfig: RestaurantConfig,
  opts?: {
    menuMetaMap?: Record<string, ItemCatalogMeta>;
    creditNotes?: any[];
    supplierGstin?: string;
    cancelledCount?: number;
    periodLabel?: string;
    gstMonth?: string;
  }
) {
  const menuMetaMap = opts?.menuMetaMap || {};
  const b2cByDate = new Map<
    string,
    { date: string; bills: number; taxable: number; cgst: number; sgst: number; service: number; gross: number }
  >();
  const b2bRows: Array<{
    date: string;
    invoiceRef: string;
    gstin: string;
    company: string;
    taxable: number;
    cgst: number;
    sgst: number;
    gross: number;
  }> = [];
  const gstr1Invoices: Gstr1InvoiceInput[] = [];

  paidOrders.forEach((o, i) => {
    const dt = new Date(o.created_at);
    const date = `${dt.getFullYear()}-${String(dt.getMonth() + 1).padStart(2, "0")}-${String(dt.getDate()).padStart(2, "0")}`;
    const invoiceRef = `TT-${String(o.id).slice(0, 6).toUpperCase()}-${i + 1}`;
    const { lineItems, taxCalc, slabs, taxRate } = resolveOrderTaxAndItems(o, restConfig, menuMetaMap);
    const b2b = extractB2BInfo(o);
    const grand = Number(o.total || 0) || taxCalc.grandTotal;

    gstr1Invoices.push({
      invoiceNumber: invoiceRef,
      settledAt: o.created_at,
      customerName: o.customer_name || "Guest",
      b2bGstin: b2b.gstin || "",
      b2bCompany: b2b.company || o.customer_name || "",
      taxableValue: taxCalc.taxableAmount,
      cgstRate: taxCalc.effectiveCgstRate,
      sgstRate: taxCalc.effectiveSgstRate,
      taxRate,
      cgst: taxCalc.cgstAmount,
      sgst: taxCalc.sgstAmount,
      grandTotal: grand,
      isComposition: taxCalc.isComposition,
      items: lineItems,
      slabs,
    });

    if (b2b.gstin) {
      b2bRows.push({
        date,
        invoiceRef: String(o.id).slice(0, 8).toUpperCase(),
        gstin: b2b.gstin,
        company: b2b.company || o.customer_name || "Corporate Guest",
        taxable: taxCalc.taxableAmount,
        cgst: taxCalc.cgstAmount,
        sgst: taxCalc.sgstAmount,
        gross: grand,
      });
    } else {
      const cur = b2cByDate.get(date) || { date, bills: 0, taxable: 0, cgst: 0, sgst: 0, service: 0, gross: 0 };
      cur.bills += 1;
      cur.taxable += taxCalc.taxableAmount;
      cur.cgst += taxCalc.cgstAmount;
      cur.sgst += taxCalc.sgstAmount;
      cur.service += taxCalc.serviceChargeAmount;
      cur.gross += grand;
      b2cByDate.set(date, cur);
    }
  });

  const cnInputs: Gstr1CreditNoteInput[] = (opts?.creditNotes || []).map((cn: any) => ({
    creditNoteNumber: cn.credit_note_number || "CN",
    originalInvoiceNumber: cn.original_invoice_number || "",
    createdAt: cn.created_at,
    buyerGstin: cn.buyer_gstin || "",
    reason: cn.reason || "",
    refundTaxable: Number(cn.refund_taxable || 0),
    refundCgst: Number(cn.refund_cgst || 0),
    refundSgst: Number(cn.refund_sgst || 0),
    refundTotal: Number(cn.refund_total || 0),
  }));

  const gstr1Summary: Gstr1SummaryResult = buildMonthlyGstr1Summary({
    monthLabel: opts?.periodLabel || "Selected Period",
    gstMonth: opts?.gstMonth || new Date().toISOString().slice(0, 7),
    supplierGstin: opts?.supplierGstin || restConfig.taxSettings.gstin || "",
    invoices: gstr1Invoices,
    creditNotes: cnInputs,
    cancelledCount: opts?.cancelledCount || 0,
  });

  return {
    b2cRows: Array.from(b2cByDate.values()).sort((a, b) => b.date.localeCompare(a.date)),
    b2bRows,
    gstr1Summary,
  };
}

export { extractCatalogMeta };

export interface RunningTableCancelAlert {
  tableNo: string;
  activeBill: number;
  activeItemsCount: number;
  removedCount: number;
  removedValue: number;
  midPrepCount: number;
  serverName: string | null;
  removedItems: Array<{
    name: string;
    amount: number;
    actorName: string;
    actorRole: string;
    source: "CAPTAIN" | "POS";
    stage: string;
    createdAt: string;
  }>;
}

export interface RemovedDishLeaderboardRow {
  name: string;
  qty: number;
  amount: number;
  captainCount: number;
  posCount: number;
  lastActor: string;
}

export interface DiscountedBillRow {
  orderId: string;
  invoiceRef: string;
  tableNo: string;
  customerName: string;
  total: number;
  discountAmount: number;
  discountPct: number;
  actorName: string;
  source: "CAPTAIN" | "POS" | "QR";
  createdAt: string;
}

export interface EnhancedStaffLeakageRow extends StaffTrustRow {
  role: string;
  source: "CAPTAIN" | "POS";
  midPrepVoidCount: number;
  discountCount: number;
}

export interface TheftAndLeakageSummary {
  removedDishesCount: number;
  removedDishesValue: number;
  midPrepRemovedCount: number;
  totalDiscountsGiven: number;
  discountedBillsCount: number;
  reprintsCount: number;
  runningTablesWithCancels: RunningTableCancelAlert[];
  mostRemovedDishes: RemovedDishLeaderboardRow[];
  discountedBills: DiscountedBillRow[];
  staffLeakageRows: EnhancedStaffLeakageRow[];
}

export function buildTheftAndLeakageSummary(params: {
  allOrders: any[];
  paidOrders: any[];
  unpaidOrders: any[];
  cancelledOrders: any[];
  auditLogs: OrderAuditLogRow[];
  shifts: ShiftClosureRecord[];
}): TheftAndLeakageSummary {
  const { allOrders, paidOrders, unpaidOrders, cancelledOrders, auditLogs, shifts } = params;

  const isCaptainLog = (l: OrderAuditLogRow): boolean => {
    const src = String(l.metadata?.source || "").toUpperCase();
    const role = String(l.actorRole || "").toUpperCase();
    return src.includes("CAPTAIN") || role === "CAPTAIN" || role === "WAITER" || role === "STEWARD";
  };

  const isMidPrepStage = (stageOrReason: string): boolean => {
    const u = stageOrReason.toUpperCase();
    return u.includes("PREPARING") || u.includes("SERVED") || u.includes("COMPLETED") || u.includes("COOKING") || u.includes("MID");
  };

  // 1. Unified Removed Dishes & Audit Void Events (deduplicating cloud/local audit logs vs inline note tags)
  let removedDishesCount = 0;
  let removedDishesValue = 0;
  let midPrepRemovedCount = 0;
  let reprintsCount = 0;

  const dishMap = new Map<string, RemovedDishLeaderboardRow>();
  const staffMap = new Map<string, EnhancedStaffLeakageRow>();

  const ensureStaff = (nameRaw?: string | null, roleRaw?: string | null, sourceGuess: "CAPTAIN" | "POS" = "POS") => {
    const clean = (nameRaw || "Counter Staff").trim() || "Counter Staff";
    const key = clean.toLowerCase();
    if (!staffMap.has(key)) {
      const roleUpper = (roleRaw || (sourceGuess === "CAPTAIN" ? "CAPTAIN" : "STAFF")).toUpperCase();
      staffMap.set(key, {
        name: clean,
        role: roleUpper,
        source: roleUpper === "CAPTAIN" || roleUpper === "WAITER" || roleUpper === "STEWARD" ? "CAPTAIN" : sourceGuess,
        shiftsClosed: 0,
        cashVariance: 0,
        voidCount: 0,
        voidAmount: 0,
        midPrepVoidCount: 0,
        reprintCount: 0,
        discountCount: 0,
        discountAmount: 0,
        status: "NORMAL",
      });
    } else if (roleRaw && staffMap.get(key)!.role === "STAFF") {
      staffMap.get(key)!.role = roleRaw.toUpperCase();
      if (["CAPTAIN", "WAITER", "STEWARD"].includes(roleRaw.toUpperCase())) {
        staffMap.get(key)!.source = "CAPTAIN";
      }
    }
    return staffMap.get(key)!;
  };

  shifts.forEach((s) => {
    const row = ensureStaff(s.closed_by, "CASHIER", "POS");
    row.shiftsClosed += 1;
    row.cashVariance += Number(s.variance || 0);
  });

  const auditedOrderIds = new Set<string>();

  auditLogs.forEach((log) => {
    if (log.orderId) auditedOrderIds.add(log.orderId);

    const fromCaptain = isCaptainLog(log);
    const staffRow = ensureStaff(log.actorName, log.actorRole, fromCaptain ? "CAPTAIN" : "POS");

    if (log.eventType === "BILL_REPRINTED") {
      reprintsCount += 1;
      staffRow.reprintCount += 1;
    } else if (log.eventType === "DISCOUNT_APPLIED") {
      staffRow.discountCount += 1;
      staffRow.discountAmount += Number(log.amount || 0);
    } else if (log.eventType === "ITEM_CANCELLED" || log.eventType === "ORDER_CANCELLED") {
      const qty = Math.max(1, Number(log.quantity || 1));
      const amt = Number(log.amount || 0);
      removedDishesCount += qty;
      removedDishesValue += amt;

      const stageText = `${log.metadata?.orderStatus || ""} ${log.reason || ""}`;
      const isMid = isMidPrepStage(stageText);
      if (isMid) {
        midPrepRemovedCount += qty;
        staffRow.midPrepVoidCount += qty;
      }

      staffRow.voidCount += qty;
      staffRow.voidAmount += amt;

      const dName = (log.itemName || "Cancelled Item").trim();
      const curDish = dishMap.get(dName.toLowerCase()) || {
        name: dName,
        qty: 0,
        amount: 0,
        captainCount: 0,
        posCount: 0,
        lastActor: staffRow.name,
      };
      curDish.qty += qty;
      curDish.amount += amt;
      if (fromCaptain) curDish.captainCount += qty;
      else curDish.posCount += qty;
      curDish.lastActor = staffRow.name;
      dishMap.set(dName.toLowerCase(), curDish);
    }
  });

  // Catch cancelled orders or inline [VOID_ITEM:...] orders not already represented in auditLogs
  allOrders.forEach((ord) => {
    if (auditedOrderIds.has(ord.id)) return;
    const info = extractOrderStaffInfo(ord);

    if (info.inlineVoids.length > 0) {
      info.inlineVoids.forEach((iv) => {
        removedDishesCount += 1;
        removedDishesValue += iv.amount;
        const isMid = isMidPrepStage(iv.stage);
        if (isMid) midPrepRemovedCount += 1;

        const staffRow = ensureStaff(iv.actor, "CAPTAIN", "CAPTAIN");
        staffRow.voidCount += 1;
        staffRow.voidAmount += iv.amount;
        if (isMid) staffRow.midPrepVoidCount += 1;

        const curDish = dishMap.get(iv.dish.toLowerCase()) || {
          name: iv.dish,
          qty: 0,
          amount: 0,
          captainCount: 0,
          posCount: 0,
          lastActor: staffRow.name,
        };
        curDish.qty += 1;
        curDish.amount += iv.amount;
        curDish.captainCount += 1;
        curDish.lastActor = staffRow.name;
        dishMap.set(iv.dish.toLowerCase(), curDish);
      });
    } else if (ord.status === "CANCELLED") {
      const lines = parseOrderLineItems(ord);
      const qtySum = lines.reduce((s, l) => s + l.qty, 0) || 1;
      const amtSum = Number(ord.total || 0);
      removedDishesCount += qtySum;
      removedDishesValue += amtSum;

      const actor = info.serverName || "Staff";
      const staffRow = ensureStaff(actor, info.source === "CAPTAIN" ? "CAPTAIN" : "STAFF", info.source === "CAPTAIN" ? "CAPTAIN" : "POS");
      staffRow.voidCount += qtySum;
      staffRow.voidAmount += amtSum;

      lines.forEach((l) => {
        const curDish = dishMap.get(l.name.toLowerCase()) || {
          name: l.name,
          qty: 0,
          amount: 0,
          captainCount: 0,
          posCount: 0,
          lastActor: actor,
        };
        curDish.qty += l.qty;
        curDish.amount += l.revenue;
        if (info.source === "CAPTAIN") curDish.captainCount += l.qty;
        else curDish.posCount += l.qty;
        curDish.lastActor = actor;
        dishMap.set(l.name.toLowerCase(), curDish);
      });
    }
  });

  // 2. Discounts Given across Paid + Open Orders
  let totalDiscountsGiven = 0;
  const discountedBills: DiscountedBillRow[] = [];

  [...paidOrders, ...unpaidOrders].forEach((ord) => {
    const matched = auditLogs.filter((l) => l.orderId === ord.id);
    const disc = extractOrderDiscount(ord, matched);
    if (disc > 0) {
      totalDiscountsGiven += disc;
      const info = extractOrderStaffInfo(ord);
      const discLog = matched.find((l) => l.eventType === "DISCOUNT_APPLIED");
      const actorName = discLog?.actorName || info.settledBy || info.serverName || "Counter Staff";
      const grossBeforeDisc = Number(ord.total || 0) + disc;
      const pct = grossBeforeDisc > 0 ? Math.round((disc / grossBeforeDisc) * 100) : 0;

      if (!discLog) {
        const sr = ensureStaff(actorName, info.source === "CAPTAIN" ? "CAPTAIN" : "CASHIER", info.source === "CAPTAIN" ? "CAPTAIN" : "POS");
        sr.discountCount += 1;
        sr.discountAmount += disc;
      }

      discountedBills.push({
        orderId: ord.id,
        invoiceRef: String(ord.id).slice(0, 8).toUpperCase(),
        tableNo: ord.table_no || "Counter",
        customerName: ord.customer_name || "Guest",
        total: Number(ord.total || 0),
        discountAmount: disc,
        discountPct: pct,
        actorName,
        source: info.source,
        createdAt: ord.created_at,
      });
    }
  });

  // 3. Running Tables With Cancelled Dishes (Active Open Tables Under Theft/Shrinkage Watch)
  const runningTableGroups = new Map<
    string,
    {
      tableNo: string;
      orders: any[];
      activeBill: number;
      activeItemsCount: number;
      serverName: string | null;
      earliestTime: number;
    }
  >();

  unpaidOrders.forEach((ord) => {
    const tName = (ord.table_no || "Counter").trim();
    const key = tName.toLowerCase();
    const info = extractOrderStaffInfo(ord);
    const itemsQty = (ord.items_json || []).reduce((s: number, it: any) => s + Math.max(1, Number(it?.quantity ?? 1)), 0);
    const createdMs = new Date(ord.created_at).getTime();

    if (!runningTableGroups.has(key)) {
      runningTableGroups.set(key, {
        tableNo: tName,
        orders: [ord],
        activeBill: Number(ord.total || 0),
        activeItemsCount: itemsQty,
        serverName: info.serverName,
        earliestTime: createdMs,
      });
    } else {
      const g = runningTableGroups.get(key)!;
      g.orders.push(ord);
      g.activeBill += Number(ord.total || 0);
      g.activeItemsCount += itemsQty;
      if (!g.serverName && info.serverName) g.serverName = info.serverName;
      if (createdMs < g.earliestTime) g.earliestTime = createdMs;
    }
  });

  const runningTablesWithCancels: RunningTableCancelAlert[] = [];
  runningTableGroups.forEach((grp) => {
    const orderIdSet = new Set(grp.orders.map((o) => o.id));
    const removedItems: RunningTableCancelAlert["removedItems"] = [];
    const seenKeys = new Set<string>();

    // From auditLogs matching active orderId or active table during this session window
    auditLogs.forEach((l) => {
      if (l.eventType !== "ITEM_CANCELLED" && l.eventType !== "ORDER_CANCELLED") return;
      const matchesId = l.orderId && orderIdSet.has(l.orderId);
      const logMs = new Date(l.created_at).getTime();
      const matchesTable =
        l.tableNo &&
        l.tableNo.trim().toLowerCase() === grp.tableNo.toLowerCase() &&
        logMs >= grp.earliestTime - 30 * 60 * 1000;

      if (matchesId || matchesTable) {
        const cap = isCaptainLog(l);
        const dish = l.itemName || "Cancelled Dish";
        const dedup = `${dish}_${Math.round(Number(l.amount || 0))}_${Math.floor(logMs / 5000)}`;
        if (!seenKeys.has(dedup)) {
          seenKeys.add(dedup);
          removedItems.push({
            name: dish,
            amount: Number(l.amount || 0),
            actorName: l.actorName || (cap ? "Captain" : "Staff"),
            actorRole: l.actorRole || (cap ? "CAPTAIN" : "STAFF"),
            source: cap ? "CAPTAIN" : "POS",
            stage: String(l.metadata?.orderStatus || l.reason || "Running Table"),
            createdAt: l.created_at,
          });
        }
      }
    });

    // From inline [VOID_ITEM:...] tags on the active order rows themselves
    grp.orders.forEach((o) => {
      const info = extractOrderStaffInfo(o);
      info.inlineVoids.forEach((iv) => {
        const alreadyLogged = removedItems.some(
          (r) => r.name.toLowerCase() === iv.dish.toLowerCase() && Math.abs(r.amount - iv.amount) < 2
        );
        if (!alreadyLogged) {
          removedItems.push({
            name: iv.dish,
            amount: iv.amount,
            actorName: iv.actor,
            actorRole: "CAPTAIN",
            source: "CAPTAIN",
            stage: iv.stage,
            createdAt: o.created_at,
          });
        }
      });
    });

    // Also include cancelled sibling rounds for the exact same open table within the last 4 hours
    cancelledOrders.forEach((co) => {
      if (String(co.table_no || "").trim().toLowerCase() !== grp.tableNo.toLowerCase()) return;
      const coMs = new Date(co.created_at).getTime();
      if (coMs < grp.earliestTime - 4 * 60 * 60 * 1000) return;
      const info = extractOrderStaffInfo(co);
      const alreadyLogged = removedItems.some((r) => Math.abs(new Date(r.createdAt).getTime() - coMs) < 15000);
      if (!alreadyLogged) {
        removedItems.push({
          name: `Cancelled Round (${(co.items_json || []).length} items)`,
          amount: Number(co.total || 0),
          actorName: info.serverName || "Staff",
          actorRole: info.source === "CAPTAIN" ? "CAPTAIN" : "STAFF",
          source: info.source === "CAPTAIN" ? "CAPTAIN" : "POS",
          stage: "CANCELLED_ROUND",
          createdAt: co.created_at,
        });
      }
    });

    if (removedItems.length > 0) {
      runningTablesWithCancels.push({
        tableNo: grp.tableNo,
        activeBill: grp.activeBill,
        activeItemsCount: grp.activeItemsCount,
        removedCount: removedItems.length,
        removedValue: removedItems.reduce((s, r) => s + r.amount, 0),
        midPrepCount: removedItems.filter((r) => isMidPrepStage(r.stage)).length,
        serverName: grp.serverName,
        removedItems,
      });
    }
  });

  const staffLeakageRows: EnhancedStaffLeakageRow[] = Array.from(staffMap.values())
    .map((r) => {
      const reviewFlag =
        Math.abs(r.cashVariance) >= 200 || r.voidCount >= 3 || r.midPrepVoidCount >= 2 || r.reprintCount >= 4;
      return {
        ...r,
        status: (reviewFlag ? "REVIEW" : "NORMAL") as "NORMAL" | "REVIEW",
      };
    })
    .sort((a, b) => {
      const aScore = a.midPrepVoidCount * 3 + a.voidCount * 2 + (Math.abs(a.cashVariance) >= 200 ? 3 : 0);
      const bScore = b.midPrepVoidCount * 3 + b.voidCount * 2 + (Math.abs(b.cashVariance) >= 200 ? 3 : 0);
      return bScore - aScore || b.voidAmount - a.voidAmount;
    });

  return {
    removedDishesCount,
    removedDishesValue,
    midPrepRemovedCount,
    totalDiscountsGiven,
    discountedBillsCount: discountedBills.length,
    reprintsCount,
    runningTablesWithCancels,
    mostRemovedDishes: Array.from(dishMap.values()).sort((a, b) => b.amount - a.amount || b.qty - a.qty),
    discountedBills: discountedBills.sort((a, b) => b.discountAmount - a.discountAmount),
    staffLeakageRows,
  };
}
