export type FounderFeatureKey =
  | "qrOrdering"
  | "kds"
  | "loyalty"
  | "inventory"
  | "promotions"
  | "reports";

export interface FeatureFlagSpec {
  key: FounderFeatureKey;
  label: string;
  description: string;
  baseIncluded: boolean;
}

export const FEATURE_FLAG_CATALOG: FeatureFlagSpec[] = [
  { key: "reports", label: "GST & Reports", description: "Day-end, GSTR-1 & CSV exports", baseIncluded: true },
  { key: "qrOrdering", label: "QR Menu & Ordering", description: "Table QR menu & guest orders", baseIncluded: false },
  { key: "kds", label: "Kitchen Display (KDS)", description: "Live kitchen screens & prep status", baseIncluded: false },
  { key: "loyalty", label: "Customer Loyalty", description: "Stars CRM & repeat guest tracking", baseIncluded: false },
  { key: "inventory", label: "Inventory & Recipes", description: "Raw material stock & POs", baseIncluded: false },
  { key: "promotions", label: "Promotions & Offers", description: "Discount banners & coupons", baseIncluded: false },
];

export type FeatureFlagsMap = Record<FounderFeatureKey, boolean>;

export interface ExplorerTableMeta {
  table: string;
  label: string;
  primaryKey: string;
  orderBy: string;
  restaurantIdColumn: string | null;
  searchColumns: string[];
  writable: boolean;
  deletable: boolean;
  blockedEditColumns: string[];
}

export const ALLOWED_EXPLORER_TABLES: Record<string, ExplorerTableMeta> = {
  restaurants: {
    table: "restaurants",
    label: "Restaurants",
    primaryKey: "id",
    orderBy: "created_at",
    restaurantIdColumn: "id",
    searchColumns: ["name", "slug", "address", "subscription_plan"],
    writable: true,
    deletable: true,
    blockedEditColumns: ["id", "created_at"],
  },
  qr_scans: {
    table: "qr_scans",
    label: "QR Scans",
    primaryKey: "id",
    orderBy: "scanned_at",
    restaurantIdColumn: "restaurant_id",
    searchColumns: ["table_name", "secure_code", "device_type", "source"],
    writable: false,
    deletable: true,
    blockedEditColumns: ["id", "scanned_at"],
  },
  locations: {
    table: "locations",
    label: "Tables / Rooms",
    primaryKey: "id",
    orderBy: "created_at",
    restaurantIdColumn: "restaurant_id",
    searchColumns: ["name", "secure_code", "type"],
    writable: true,
    deletable: true,
    blockedEditColumns: ["id", "restaurant_id", "created_at"],
  },
  menu_items_v2: {
    table: "menu_items_v2",
    label: "Menu Items",
    primaryKey: "id",
    orderBy: "created_at",
    restaurantIdColumn: "restaurant_id",
    searchColumns: ["name", "category", "description", "hsn_code"],
    writable: true,
    deletable: true,
    blockedEditColumns: ["id", "restaurant_id", "created_at"],
  },
  orders: {
    table: "orders",
    label: "Orders",
    primaryKey: "id",
    orderBy: "created_at",
    restaurantIdColumn: "restaurant_id",
    searchColumns: ["table_no", "status", "payment_status", "payment_method", "customer_phone"],
    writable: true,
    deletable: true,
    blockedEditColumns: ["id", "restaurant_id", "created_at"],
  },
  invoices: {
    table: "invoices",
    label: "Invoices",
    primaryKey: "id",
    orderBy: "created_at",
    restaurantIdColumn: "restaurant_id",
    searchColumns: ["invoice_number", "customer_name", "customer_phone", "buyer_gstin"],
    writable: true,
    deletable: false,
    blockedEditColumns: ["id", "restaurant_id", "created_at"],
  },
  customers: {
    table: "customers",
    label: "Customers",
    primaryKey: "id",
    orderBy: "created_at",
    restaurantIdColumn: "restaurant_id",
    searchColumns: ["name", "phone", "email"],
    writable: true,
    deletable: true,
    blockedEditColumns: ["id", "restaurant_id", "created_at"],
  },
  inventory_items: {
    table: "inventory_items",
    label: "Inventory & Staff",
    primaryKey: "id",
    orderBy: "created_at",
    restaurantIdColumn: "restaurant_id",
    searchColumns: ["name", "category", "storage_unit"],
    writable: true,
    deletable: true,
    blockedEditColumns: ["id", "restaurant_id", "created_at"],
  },
  order_audit_logs: {
    table: "order_audit_logs",
    label: "Order Audit Logs",
    primaryKey: "id",
    orderBy: "created_at",
    restaurantIdColumn: "restaurant_id",
    searchColumns: ["event_type", "table_no", "item_name", "actor_name"],
    writable: false,
    deletable: true,
    blockedEditColumns: ["id", "created_at"],
  },
  shift_closures: {
    table: "shift_closures",
    label: "Shift Closures",
    primaryKey: "id",
    orderBy: "created_at",
    restaurantIdColumn: "restaurant_id",
    searchColumns: ["closed_by", "notes"],
    writable: false,
    deletable: true,
    blockedEditColumns: ["id", "created_at"],
  },
  demo_requests: {
    table: "demo_requests",
    label: "Demo Leads",
    primaryKey: "id",
    orderBy: "created_at",
    restaurantIdColumn: null,
    searchColumns: ["restaurant_name", "name", "phone", "email", "city", "status"],
    writable: true,
    deletable: true,
    blockedEditColumns: ["id", "created_at"],
  },
  payment_links: {
    table: "payment_links",
    label: "SaaS Pay Links",
    primaryKey: "id",
    orderBy: "created_at",
    restaurantIdColumn: "restaurant_id",
    searchColumns: ["token", "plan_label", "status"],
    writable: true,
    deletable: true,
    blockedEditColumns: ["id", "created_at"],
  },
  founder_audit_logs: {
    table: "founder_audit_logs",
    label: "Founder Audit Log",
    primaryKey: "id",
    orderBy: "created_at",
    restaurantIdColumn: "restaurant_id",
    searchColumns: ["action", "target_table", "summary", "founder_email"],
    writable: false,
    deletable: false,
    blockedEditColumns: ["id", "created_at"],
  },
};

export function safeParseBgConfig(rawBg: unknown): Record<string, any> {
  if (!rawBg) return {};
  if (typeof rawBg === "object" && !Array.isArray(rawBg)) {
    return { ...(rawBg as Record<string, any>) };
  }
  if (typeof rawBg === "string") {
    const trimmed = rawBg.trim();
    if (!trimmed) return {};
    try {
      const parsed = JSON.parse(trimmed);
      if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) {
        return parsed as Record<string, any>;
      }
    } catch {}
  }
  return {};
}

export function extractFeatureFlags(restaurant: any): FeatureFlagsMap {
  const bg = safeParseBgConfig(restaurant?.bg_image);
  const saved = bg.featureFlags && typeof bg.featureFlags === "object" ? bg.featureFlags : {};
  const planStr = String(restaurant?.subscription_plan || "").toLowerCase();
  const isBaseOnly = planStr.includes("base") || planStr.includes("699");

  const result = {} as FeatureFlagsMap;
  for (const spec of FEATURE_FLAG_CATALOG) {
    if (typeof saved[spec.key] === "boolean") {
      result[spec.key] = saved[spec.key];
    } else {
      result[spec.key] = isBaseOnly ? spec.baseIncluded : true;
    }
  }
  return result;
}

export function isOrderRevenueEligible(order: any): boolean {
  const st = String(order?.status || "").trim().toUpperCase();
  return st !== "CANCELLED" && st !== "REJECTED";
}

function getIstDayKey(isoOrMs: string | number | Date): string {
  const ms = typeof isoOrMs === "number" ? isoOrMs : new Date(isoOrMs).getTime();
  if (!Number.isFinite(ms)) return "";
  // Offset +05:30 to align daily restaurant buckets with Indian business days
  return new Date(ms + 19800000).toISOString().slice(0, 10);
}

function getIstHour(isoOrMs: string | number | Date): number {
  const ms = typeof isoOrMs === "number" ? isoOrMs : new Date(isoOrMs).getTime();
  if (!Number.isFinite(ms)) return 0;
  return new Date(ms + 19800000).getUTCHours();
}

export interface RestaurantTelemetrySummary {
  ordersToday: number;
  orders30d: number;
  ordersTotal: number;
  revenueToday: number;
  revenueMonth: number;
  revenueTotal: number;
  dishesCount: number;
  tablesCount: number;
  staffCount: number;
  scansToday: number;
  scans7d: number;
  scansTotal: number;
  conversionPct: number;
  lastOrderAt: string | null;
  lastScanAt: string | null;
}

export function computeRestaurantTelemetry(params: {
  orders: any[];
  locations: any[];
  menuItems: any[];
  staffRows: any[];
  qrScans: any[];
  nowMs?: number;
}): RestaurantTelemetrySummary {
  const nowMs = params.nowMs ?? Date.now();
  const todayKey = getIstDayKey(nowMs);
  const cutoff7d = nowMs - 7 * 86400000;
  const cutoff30d = nowMs - 30 * 86400000;

  let ordersToday = 0;
  let orders30d = 0;
  let ordersTotal = 0;
  let revenueToday = 0;
  let revenueMonth = 0;
  let revenueTotal = 0;
  let lastOrderAt: string | null = null;
  let qrOrdersCount = 0;

  for (const ord of params.orders || []) {
    if (!isOrderRevenueEligible(ord)) continue;
    ordersTotal++;
    const amt = Number(ord.total || ord.grand_total || 0);
    revenueTotal += Number.isFinite(amt) ? amt : 0;

    const createdMs = new Date(ord.created_at).getTime();
    if (Number.isFinite(createdMs)) {
      if (!lastOrderAt || createdMs > new Date(lastOrderAt).getTime()) {
        lastOrderAt = ord.created_at;
      }
      if (getIstDayKey(createdMs) === todayKey) {
        ordersToday++;
        revenueToday += Number.isFinite(amt) ? amt : 0;
      }
      if (createdMs >= cutoff30d) {
        orders30d++;
        revenueMonth += Number.isFinite(amt) ? amt : 0;
      }
    }

    const src = String(ord.source || ord.order_source || ord.channel || "").toUpperCase();
    if (src.includes("QR") || (!src && ord.table_no && String(ord.table_no).toUpperCase() !== "TAKEAWAY")) {
      qrOrdersCount++;
    }
  }

  let scansToday = 0;
  let scans7d = 0;
  let scansTotal = 0;
  let lastScanAt: string | null = null;

  for (const scan of params.qrScans || []) {
    scansTotal++;
    const scanTs = new Date(scan.scanned_at || scan.created_at).getTime();
    if (Number.isFinite(scanTs)) {
      if (!lastScanAt || scanTs > new Date(lastScanAt).getTime()) {
        lastScanAt = scan.scanned_at || scan.created_at;
      }
      if (getIstDayKey(scanTs) === todayKey) scansToday++;
      if (scanTs >= cutoff7d) scans7d++;
    }
  }

  const conversionPct =
    scansTotal > 0 ? Math.min(100, Math.round((qrOrdersCount / scansTotal) * 1000) / 10) : 0;

  return {
    ordersToday,
    orders30d,
    ordersTotal,
    revenueToday: Math.round(revenueToday * 100) / 100,
    revenueMonth: Math.round(revenueMonth * 100) / 100,
    revenueTotal: Math.round(revenueTotal * 100) / 100,
    dishesCount: (params.menuItems || []).length,
    tablesCount: (params.locations || []).length,
    staffCount: (params.staffRows || []).length,
    scansToday,
    scans7d,
    scansTotal,
    conversionPct,
    lastOrderAt,
    lastScanAt,
  };
}

export interface DailyTrendPoint {
  date: string;
  label: string;
  orders: number;
  revenue: number;
  scans: number;
  signups: number;
}

export function buildDailyTrendSeries(params: {
  orders?: any[];
  scans?: any[];
  restaurants?: any[];
  days?: number;
  nowMs?: number;
}): DailyTrendPoint[] {
  const days = Math.max(1, Math.min(90, params.days ?? 14));
  const nowMs = params.nowMs ?? Date.now();
  const map = new Map<string, DailyTrendPoint>();

  for (let i = days - 1; i >= 0; i--) {
    const ms = nowMs - i * 86400000;
    const key = getIstDayKey(ms);
    const [, mm, dd] = key.split("-");
    map.set(key, {
      date: key,
      label: `${dd}/${mm}`,
      orders: 0,
      revenue: 0,
      scans: 0,
      signups: 0,
    });
  }

  for (const ord of params.orders || []) {
    if (!isOrderRevenueEligible(ord)) continue;
    const bucket = map.get(getIstDayKey(ord.created_at));
    if (!bucket) continue;
    bucket.orders++;
    bucket.revenue += Number(ord.total || ord.grand_total || 0) || 0;
  }

  for (const scan of params.scans || []) {
    const bucket = map.get(getIstDayKey(scan.scanned_at || scan.created_at));
    if (bucket) bucket.scans++;
  }

  for (const rest of params.restaurants || []) {
    const bucket = map.get(getIstDayKey(rest.created_at));
    if (bucket) bucket.signups++;
  }

  return Array.from(map.values()).map((b) => ({
    ...b,
    revenue: Math.round(b.revenue * 100) / 100,
  }));
}

export function buildRestaurantXrayAnalytics(params: {
  orders: any[];
  locations: any[];
  qrScans: any[];
  days?: number;
  nowMs?: number;
}) {
  const dailySeries = buildDailyTrendSeries({
    orders: params.orders,
    scans: params.qrScans,
    days: params.days ?? 14,
    nowMs: params.nowMs,
  });

  const hourlyBuckets = Array.from({ length: 24 }, (_, hour) => ({
    hour,
    label: `${String(hour).padStart(2, "0")}:00`,
    orders: 0,
    scans: 0,
    revenue: 0,
  }));

  const paymentTotals: Record<string, { method: string; count: number; amount: number }> = {};
  const dishStats = new Map<string, { name: string; qty: number; revenue: number }>();
  const tableStatsMap = new Map<
    string,
    { id: string; name: string; secureCode: string; type: string; scans: number; orders: number; revenue: number }
  >();

  for (const loc of params.locations || []) {
    const norm = String(loc.name || "").trim().toLowerCase();
    tableStatsMap.set(norm || loc.id, {
      id: loc.id,
      name: loc.name,
      secureCode: loc.secure_code,
      type: loc.type || "TABLE",
      scans: 0,
      orders: 0,
      revenue: 0,
    });
  }

  for (const scan of params.qrScans || []) {
    const hr = getIstHour(scan.scanned_at || scan.created_at);
    if (hourlyBuckets[hr]) hourlyBuckets[hr].scans++;
    const keyById = Array.from(tableStatsMap.values()).find((t) => t.id === scan.location_id);
    const keyByName = tableStatsMap.get(String(scan.table_name || "").trim().toLowerCase());
    const target = keyById || keyByName;
    if (target) target.scans++;
  }

  for (const ord of params.orders || []) {
    if (!isOrderRevenueEligible(ord)) continue;
    const total = Number(ord.total || ord.grand_total || 0) || 0;
    const hr = getIstHour(ord.created_at);
    if (hourlyBuckets[hr]) {
      hourlyBuckets[hr].orders++;
      hourlyBuckets[hr].revenue += total;
    }

    const method = String(ord.payment_method || "UNPAID / PENDING").trim().toUpperCase();
    if (!paymentTotals[method]) {
      paymentTotals[method] = { method, count: 0, amount: 0 };
    }
    paymentTotals[method].count++;
    paymentTotals[method].amount += total;

    const tblNorm = String(ord.table_no || "").trim().toLowerCase();
    if (tblNorm && tableStatsMap.has(tblNorm)) {
      const tbl = tableStatsMap.get(tblNorm)!;
      tbl.orders++;
      tbl.revenue += total;
    }

    const items = Array.isArray(ord.items_json)
      ? ord.items_json
      : typeof ord.items_json === "string"
      ? (() => {
          try {
            return JSON.parse(ord.items_json);
          } catch {
            return [];
          }
        })()
      : [];

    for (const item of items) {
      const itemName = String(item?.name || "").trim();
      if (!itemName) continue;
      const qty = Math.max(1, Number(item?.qty || item?.quantity || 1) || 1);
      const price = Number(item?.price || item?.unit_price || 0) || 0;
      const cur = dishStats.get(itemName) || { name: itemName, qty: 0, revenue: 0 };
      cur.qty += qty;
      cur.revenue += price * qty;
      dishStats.set(itemName, cur);
    }
  }

  return {
    dailySeries,
    hourlyBuckets: hourlyBuckets.map((h) => ({ ...h, revenue: Math.round(h.revenue * 100) / 100 })),
    paymentSplit: Object.values(paymentTotals)
      .map((p) => ({ ...p, amount: Math.round(p.amount * 100) / 100 }))
      .sort((a, b) => b.amount - a.amount),
    topDishes: Array.from(dishStats.values())
      .map((d) => ({ ...d, revenue: Math.round(d.revenue * 100) / 100 }))
      .sort((a, b) => b.revenue - a.revenue || b.qty - a.qty)
      .slice(0, 12),
    tablePerformance: Array.from(tableStatsMap.values()).map((t) => ({
      ...t,
      revenue: Math.round(t.revenue * 100) / 100,
    })),
  };
}

export function rowsToCsv(rows: Record<string, any>[]): string {
  if (!Array.isArray(rows) || rows.length === 0) return "";
  const headerSet = new Set<string>();
  for (const row of rows) {
    Object.keys(row || {}).forEach((k) => headerSet.add(k));
  }
  const headers = Array.from(headerSet);

  const escapeCell = (val: any) => {
    const raw =
      val === null || val === undefined
        ? ""
        : typeof val === "object"
        ? JSON.stringify(val)
        : String(val);
    if (/[",\r\n]/.test(raw)) {
      return `"${raw.replace(/"/g, '""')}"`;
    }
    return raw;
  };

  return [headers.join(","), ...rows.map((r) => headers.map((h) => escapeCell(r?.[h])).join(","))].join(
    "\r\n"
  );
}
