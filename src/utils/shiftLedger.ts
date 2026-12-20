import { logOrderAuditEvent } from "@/utils/auditLogger";
import { patchRestaurantBgConfig } from "@/utils/adminConfig";

export type DrawerMovementKind = "PETTY_OUT" | "SAFE_DROP" | "CASH_IN";

export interface DrawerMovement {
  id: string;
  kind: DrawerMovementKind;
  label: string;
  amount: number;
  createdAt: string;
  actorName?: string;
}

export interface ActiveShiftSession {
  id: string;
  restaurantId: string;
  businessDate: string; // YYYY-MM-DD (local business day, 4 AM rollover)
  status: "OPEN";
  openedAt: string;
  openedBy: string;
  openingFloat: number;
  movements: DrawerMovement[];
}

export interface ExtendedShiftClosureRecord {
  id: string;
  restaurant_id: string;
  closed_by: string;
  opening_float: number;
  cash_sales: number;
  petty_cash_total: number;
  expected_cash: number;
  counted_cash: number;
  variance: number;
  upi_total: number;
  card_total: number;
  petty_cash_items?: any;
  notes?: string;
  created_at: string;
  // Derived metadata stored safely in JSONB or extended columns
  business_date?: string;
  opened_at?: string;
  opened_by?: string;
  cash_in_total?: number;
  safe_drop_total?: number;
  kept_in_drawer?: number;
  handed_over_cash?: number;
  gross_sales?: number;
  discounts_total?: number;
  order_count?: number;
  blind_close?: boolean;
  movements?: DrawerMovement[];
}

export const SHIFT_STATE_EVENT = "pos_shift_state_sync";

/**
 * Returns YYYY-MM-DD business date using a 4:00 AM cutoff so late-night
 * closing (e.g. 12:30 AM - 3:59 AM) still stays in the same operating day.
 */
export function getBusinessDateKey(dateInput: Date | string = new Date()): string {
  const d = typeof dateInput === "string" ? new Date(dateInput) : new Date(dateInput.getTime());
  if (Number.isNaN(d.getTime())) {
    const now = new Date();
    now.setHours(now.getHours() - 4);
    return `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, "0")}-${String(now.getDate()).padStart(2, "0")}`;
  }
  d.setHours(d.getHours() - 4);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
}

export function getBusinessDayStartIso(businessDateKey: string): string {
  const [y, m, d] = businessDateKey.split("-").map((v) => parseInt(v, 10));
  if (!y || !m || !d) return new Date().toISOString();
  const dt = new Date(y, m - 1, d, 4, 0, 0, 0);
  return dt.toISOString();
}

function dispatchShiftEvent(restId: string, shift: ActiveShiftSession | null) {
  if (typeof window === "undefined") return;
  window.dispatchEvent(new CustomEvent(SHIFT_STATE_EVENT, { detail: { restaurantId: restId, shift } }));
}

export function readActiveShiftLocal(restId: string): ActiveShiftSession | null {
  if (typeof window === "undefined" || !restId) return null;
  try {
    const raw = localStorage.getItem(`tabletapy_active_shift_${restId}`);
    if (!raw) return null;
    const parsed = JSON.parse(raw);
    if (parsed && parsed.status === "OPEN" && parsed.openedAt) {
      return {
        ...parsed,
        businessDate: parsed.businessDate || getBusinessDateKey(parsed.openedAt),
        movements: Array.isArray(parsed.movements) ? parsed.movements : [],
      };
    }
  } catch {}
  return null;
}

export function saveActiveShiftLocal(restId: string, shift: ActiveShiftSession | null): void {
  if (typeof window === "undefined" || !restId) return;
  try {
    if (shift) {
      localStorage.setItem(`tabletapy_active_shift_${restId}`, JSON.stringify(shift));
    } else {
      localStorage.removeItem(`tabletapy_active_shift_${restId}`);
    }
    dispatchShiftEvent(restId, shift);
  } catch {}
}

export function readNextShiftFloatLocal(restId: string, fallback: number = 1500): number {
  if (typeof window === "undefined" || !restId) return fallback;
  try {
    const raw =
      localStorage.getItem(`tabletapy_next_shift_float_${restId}`) ??
      localStorage.getItem(`tabletapy_opening_float_${restId}`);
    if (raw !== null) {
      const n = Number(raw);
      if (!Number.isNaN(n) && n >= 0) return Math.round(n);
    }
  } catch {}
  return fallback;
}

export function saveNextShiftFloatLocal(restId: string, amount: number): void {
  if (typeof window === "undefined" || !restId) return;
  try {
    const clean = Math.max(0, Math.round(Number(amount) || 0));
    localStorage.setItem(`tabletapy_next_shift_float_${restId}`, String(clean));
    localStorage.setItem(`tabletapy_opening_float_${restId}`, String(clean));
  } catch {}
}

export async function syncActiveShiftFromCloud(
  supabase: any,
  restId: string
): Promise<{ activeShift: ActiveShiftSession | null; nextShiftFloat: number }> {
  let localShift = readActiveShiftLocal(restId);
  let nextFloat = readNextShiftFloatLocal(restId, 1500);

  try {
    const { data } = await supabase
      .from("restaurants")
      .select("bg_image")
      .eq("id", restId)
      .maybeSingle();

    if (data?.bg_image) {
      const parsed = typeof data.bg_image === "string" ? JSON.parse(data.bg_image) : data.bg_image;
      if (parsed && typeof parsed === "object") {
        if (typeof parsed.nextShiftFloat === "number" && parsed.nextShiftFloat >= 0) {
          nextFloat = Math.round(parsed.nextShiftFloat);
          saveNextShiftFloatLocal(restId, nextFloat);
        }
        if (parsed.activeShift && parsed.activeShift.status === "OPEN") {
          const cloudShift = parsed.activeShift as ActiveShiftSession;
          // Keep whichever has newer movements or opening timestamp
          if (!localShift || new Date(cloudShift.openedAt) >= new Date(localShift.openedAt)) {
            const mergedMovs = cloudShift.movements?.length
              ? cloudShift.movements
              : localShift?.id === cloudShift.id
              ? localShift.movements
              : [];
            localShift = {
              ...cloudShift,
              businessDate: cloudShift.businessDate || getBusinessDateKey(cloudShift.openedAt),
              movements: mergedMovs,
            };
            saveActiveShiftLocal(restId, localShift);
          }
        } else if (parsed.activeShift === null && localShift) {
          // Closed from another terminal
          localShift = null;
          saveActiveShiftLocal(restId, null);
        }
      }
    }
  } catch {}

  return { activeShift: localShift, nextShiftFloat: nextFloat };
}

export async function startShiftSession(
  supabase: any,
  restId: string,
  params: { openingFloat: number; openedBy: string; openedAt?: string; businessDate?: string; silent?: boolean }
): Promise<ActiveShiftSession> {
  const cleanFloat = Math.max(0, Math.round(Number(params.openingFloat) || 0));
  const openedAtIso = params.openedAt || new Date().toISOString();
  const bizDate = params.businessDate || getBusinessDateKey(openedAtIso);
  const shift: ActiveShiftSession = {
    id: `shf_${bizDate.replace(/-/g, "")}_${Date.now()}`,
    restaurantId: restId,
    businessDate: bizDate,
    status: "OPEN",
    openedAt: openedAtIso,
    openedBy: (params.openedBy || "POS Counter").trim() || "POS Counter",
    openingFloat: cleanFloat,
    movements: [],
  };

  saveActiveShiftLocal(restId, shift);
  saveNextShiftFloatLocal(restId, cleanFloat);

  void patchRestaurantBgConfig(supabase, restId, {
    activeShift: shift,
    nextShiftFloat: cleanFloat,
  });

  if (!params.silent) {
    void logOrderAuditEvent(supabase, {
      restaurantId: restId,
      tableNo: `Day ${bizDate}`,
      eventType: "SHIFT_OPENED",
      itemName: `Day Started (${bizDate})`,
      quantity: 1,
      amount: cleanFloat,
      actorName: shift.openedBy,
      actorRole: "CASHIER",
      reason: `Business day ${bizDate} active (float ₹${cleanFloat})`,
    });
  }

  return shift;
}

export async function recordDrawerMovement(
  supabase: any,
  restId: string,
  input: { kind: DrawerMovementKind; label: string; amount: number; actorName?: string }
): Promise<ActiveShiftSession | null> {
  const cleanAmt = Math.max(0, Math.round(Number(input.amount) || 0));
  if (!input.label.trim() || cleanAmt <= 0) return readActiveShiftLocal(restId);

  let current = readActiveShiftLocal(restId);
  if (!current) {
    current = await startShiftSession(supabase, restId, {
      openingFloat: readNextShiftFloatLocal(restId, 0),
      openedBy: input.actorName || "POS Counter",
    });
  }

  const nextMov: DrawerMovement = {
    id: `mov_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
    kind: input.kind,
    label: input.label.trim(),
    amount: cleanAmt,
    createdAt: new Date().toISOString(),
    actorName: input.actorName || "POS Counter",
  };

  const updated: ActiveShiftSession = {
    ...current,
    movements: [...current.movements, nextMov],
  };

  saveActiveShiftLocal(restId, updated);
  void patchRestaurantBgConfig(supabase, restId, { activeShift: updated });

  const eventType =
    input.kind === "SAFE_DROP"
      ? "CASH_DROP"
      : input.kind === "CASH_IN"
      ? "CASH_IN"
      : "PETTY_CASH_OUT";

  void logOrderAuditEvent(supabase, {
    restaurantId: restId,
    tableNo: "Cash Drawer",
    eventType,
    itemName: nextMov.label,
    quantity: 1,
    amount: cleanAmt,
    actorName: nextMov.actorName || "POS Counter",
    actorRole: "CASHIER",
    reason:
      input.kind === "SAFE_DROP"
        ? "Safe drop handed to owner / bank"
        : input.kind === "CASH_IN"
        ? "Cash / change added to drawer"
        : "Petty cash paid out from drawer",
  });

  return updated;
}

export async function removeDrawerMovementFromShift(
  supabase: any,
  restId: string,
  movementId: string
): Promise<ActiveShiftSession | null> {
  const current = readActiveShiftLocal(restId);
  if (!current) return null;
  const updated: ActiveShiftSession = {
    ...current,
    movements: current.movements.filter((m) => m.id !== movementId),
  };
  saveActiveShiftLocal(restId, updated);
  void patchRestaurantBgConfig(supabase, restId, { activeShift: updated });
  return updated;
}

export function summarizeDrawerMovements(movements: DrawerMovement[] = []): {
  pettyOutTotal: number;
  safeDropTotal: number;
  cashInTotal: number;
  netAdjustment: number;
} {
  let pettyOutTotal = 0;
  let safeDropTotal = 0;
  let cashInTotal = 0;

  for (const m of movements) {
    const amt = Number(m.amount) || 0;
    if (m.kind === "CASH_IN") cashInTotal += amt;
    else if (m.kind === "SAFE_DROP") safeDropTotal += amt;
    else pettyOutTotal += amt;
  }

  return {
    pettyOutTotal,
    safeDropTotal,
    cashInTotal,
    netAdjustment: cashInTotal - pettyOutTotal - safeDropTotal,
  };
}

/**
 * Accurately classifies order payments into Cash, UPI, Card, Discounts & Complimentary (NC),
 * including SPLIT payments formatted as `SPLIT (Cash Rs X + UPI Rs Y)` or `[Split: Cash ₹X + UPI ₹Y]`.
 */
export function computeShiftSalesBreakdown(paidOrders: any[]): {
  cashSales: number;
  upiTotal: number;
  cardTotal: number;
  grossSales: number;
  discountsTotal: number;
  ncCount: number;
  orderCount: number;
} {
  let cashSales = 0;
  let upiTotal = 0;
  let cardTotal = 0;
  let discountsTotal = 0;
  let ncCount = 0;

  for (const ord of paidOrders || []) {
    const amt = Number(ord.total) || 0;
    const pm = String(ord.payment_method || "").toUpperCase();
    const note = String(ord.note || "");

    const discAmt = Number(ord.discount_amount || 0);
    if (discAmt > 0) discountsTotal += discAmt;
    if (pm.includes("NC") || note.includes("Complimentary") || amt === 0) {
      if (amt === 0) ncCount += 1;
    }

    if (pm.includes("SPLIT")) {
      const pmMatch = pm.match(/CASH\s*(?:RS\.?|₹)?\s*([0-9]+(?:\.[0-9]+)?)\s*\+\s*UPI\s*(?:RS\.?|₹)?\s*([0-9]+(?:\.[0-9]+)?)/i);
      const noteMatch = note.match(/\[Split:\s*Cash\s*₹?\s*([0-9]+(?:\.[0-9]+)?)\s*\+\s*UPI\s*₹?\s*([0-9]+(?:\.[0-9]+)?)\]/i);
      const match = pmMatch || noteMatch;
      if (match) {
        const cashPart = Number(match[1]) || 0;
        const upiPart = Number(match[2]) || Math.max(0, amt - cashPart);
        cashSales += cashPart;
        upiTotal += upiPart;
        continue;
      }
    }

    if (pm.includes("UPI") || pm.includes("QR")) {
      upiTotal += amt;
    } else if (pm.includes("CARD") || pm.includes("EDC")) {
      cardTotal += amt;
    } else if (pm.includes("CASH") || pm.includes("COUNTER")) {
      cashSales += amt;
    } else {
      cashSales += amt;
    }
  }

  return {
    cashSales,
    upiTotal,
    cardTotal,
    grossSales: cashSales + upiTotal + cardTotal,
    discountsTotal,
    ncCount,
    orderCount: (paidOrders || []).length,
  };
}

export function normalizeShiftClosureRow(row: any): ExtendedShiftClosureRecord {
  const rawItems = row?.petty_cash_items;
  let movements: DrawerMovement[] = [];
  let meta: any = {};

  if (Array.isArray(rawItems)) {
    movements = rawItems.map((it: any) => ({
      id: it.id || `m_${Math.random()}`,
      kind: it.kind === "SAFE_DROP" || it.kind === "CASH_IN" ? it.kind : "PETTY_OUT",
      label: it.label || it.reason || "Drawer Movement",
      amount: Number(it.amount) || 0,
      createdAt: it.createdAt || row.created_at,
      actorName: it.actorName,
    }));
  } else if (rawItems && typeof rawItems === "object") {
    meta = rawItems._meta || {};
    const list = Array.isArray(rawItems.movements) ? rawItems.movements : [];
    movements = list.map((it: any) => ({
      id: it.id || `m_${Math.random()}`,
      kind: it.kind === "SAFE_DROP" || it.kind === "CASH_IN" ? it.kind : "PETTY_OUT",
      label: it.label || it.reason || "Drawer Movement",
      amount: Number(it.amount) || 0,
      createdAt: it.createdAt || row.created_at,
      actorName: it.actorName,
    }));
  }

  const movSummary = summarizeDrawerMovements(movements);
  const resolvedOpenedAt = row.opened_at || meta.opened_at;
  const resolvedBizDate =
    row.business_date ||
    meta.business_date ||
    getBusinessDateKey(resolvedOpenedAt || row.created_at);

  return {
    ...row,
    business_date: resolvedBizDate,
    opening_float: Number(row.opening_float || 0),
    cash_sales: Number(row.cash_sales || 0),
    petty_cash_total: Number(row.petty_cash_total ?? movSummary.pettyOutTotal),
    expected_cash: Number(row.expected_cash || 0),
    counted_cash: Number(row.counted_cash || 0),
    variance: Number(row.variance || 0),
    upi_total: Number(row.upi_total || 0),
    card_total: Number(row.card_total || 0),
    opened_at: resolvedOpenedAt,
    opened_by: row.opened_by || meta.opened_by,
    cash_in_total: row.cash_in_total ?? meta.cash_in_total ?? movSummary.cashInTotal,
    safe_drop_total: row.safe_drop_total ?? meta.safe_drop_total ?? movSummary.safeDropTotal,
    kept_in_drawer: row.kept_in_drawer ?? meta.kept_in_drawer,
    handed_over_cash: row.handed_over_cash ?? meta.handed_over_cash,
    gross_sales: row.gross_sales ?? meta.gross_sales,
    discounts_total: row.discounts_total ?? meta.discounts_total,
    order_count: row.order_count ?? meta.order_count,
    blind_close: row.blind_close ?? meta.blind_close,
    movements,
  };
}

export async function loadShiftHistory(
  supabase: any,
  restId: string,
  limitCount: number = 10
): Promise<ExtendedShiftClosureRecord[]> {
  if (!restId) return [];
  let cloudRows: ExtendedShiftClosureRecord[] = [];

  try {
    const { data } = await supabase
      .from("shift_closures")
      .select("*")
      .eq("restaurant_id", restId)
      .order("created_at", { ascending: false })
      .limit(Math.max(limitCount * 2, 20));
    if (Array.isArray(data)) {
      cloudRows = data.map(normalizeShiftClosureRow);
    }
  } catch {}

  let localRows: ExtendedShiftClosureRecord[] = [];
  if (typeof window !== "undefined") {
    try {
      const raw = localStorage.getItem(`tabletapy_shift_closures_${restId}`);
      if (raw) {
        const parsed = JSON.parse(raw);
        if (Array.isArray(parsed)) {
          localRows = parsed.map(normalizeShiftClosureRow);
        }
      }
    } catch {}
  }

  // Merge & deduplicate by business_date so reopening/re-closing same day counts as ONE day
  const byDay = new Map<string, ExtendedShiftClosureRecord>();
  const allRows = [...cloudRows, ...localRows].sort(
    (a, b) => new Date(b.created_at).getTime() - new Date(a.created_at).getTime()
  );

  for (const row of allRows) {
    const key = row.business_date || getBusinessDateKey(row.opened_at || row.created_at);
    if (!byDay.has(key)) {
      byDay.set(key, { ...row, business_date: key });
    }
  }

  return Array.from(byDay.values())
    .sort((a, b) => new Date(b.created_at).getTime() - new Date(a.created_at).getTime())
    .slice(0, limitCount);
}

/**
 * Saves or updates the single business-day record in localStorage + Supabase so
 * closing & reopening within the same business day never splits 1 day into 2 records.
 */
export async function saveDayClosureRecord(
  supabase: any,
  restId: string,
  record: ExtendedShiftClosureRecord
): Promise<ExtendedShiftClosureRecord> {
  const bizDate = record.business_date || getBusinessDateKey(record.opened_at || record.created_at);
  const fullRecord: ExtendedShiftClosureRecord = {
    ...record,
    business_date: bizDate,
  };

  // 1. Update local storage (deduplicated by business_date)
  if (typeof window !== "undefined") {
    try {
      const raw = localStorage.getItem(`tabletapy_shift_closures_${restId}`);
      const prev: ExtendedShiftClosureRecord[] = raw ? JSON.parse(raw) : [];
      const filtered = prev.filter(
        (r) => (r.business_date || getBusinessDateKey(r.opened_at || r.created_at)) !== bizDate
      );
      localStorage.setItem(
        `tabletapy_shift_closures_${restId}`,
        JSON.stringify([fullRecord, ...filtered].slice(0, 45))
      );
    } catch {}
  }

  // 2. Sync base schema columns + JSONB metadata safely to Supabase
  const payload = {
    restaurant_id: restId,
    closed_by: fullRecord.closed_by,
    opening_float: fullRecord.opening_float,
    cash_sales: fullRecord.cash_sales,
    petty_cash_total: fullRecord.petty_cash_total,
    expected_cash: fullRecord.expected_cash,
    counted_cash: fullRecord.counted_cash,
    variance: fullRecord.variance,
    upi_total: fullRecord.upi_total,
    card_total: fullRecord.card_total,
    petty_cash_items: fullRecord.petty_cash_items || {
      movements: fullRecord.movements || [],
      _meta: {
        business_date: bizDate,
        opened_at: fullRecord.opened_at,
        opened_by: fullRecord.opened_by,
        cash_in_total: fullRecord.cash_in_total || 0,
        safe_drop_total: fullRecord.safe_drop_total || 0,
        kept_in_drawer: fullRecord.kept_in_drawer ?? fullRecord.counted_cash,
        handed_over_cash: fullRecord.handed_over_cash ?? 0,
        gross_sales: fullRecord.gross_sales ?? 0,
        discounts_total: fullRecord.discounts_total ?? 0,
        order_count: fullRecord.order_count ?? 0,
        blind_close: Boolean(fullRecord.blind_close),
      },
    },
    notes: fullRecord.notes || "",
    created_at: fullRecord.created_at,
  };

  try {
    const dayStartIso = getBusinessDayStartIso(bizDate);
    const { data: existingRows } = await supabase
      .from("shift_closures")
      .select("id, created_at, petty_cash_items")
      .eq("restaurant_id", restId)
      .gte("created_at", dayStartIso)
      .order("created_at", { ascending: false })
      .limit(5);

    const existingSameDay = (existingRows || []).find((r: any) => {
      const mDate = r?.petty_cash_items?._meta?.business_date || getBusinessDateKey(r.created_at);
      return mDate === bizDate;
    });

    if (existingSameDay?.id) {
      const { data: updatedRow } = await supabase
        .from("shift_closures")
        .update(payload)
        .eq("id", existingSameDay.id)
        .select("*")
        .maybeSingle();
      if (updatedRow) return normalizeShiftClosureRow({ ...fullRecord, ...updatedRow });
    } else {
      const { data: insertedRow } = await supabase
        .from("shift_closures")
        .insert(payload)
        .select("*")
        .maybeSingle();
      if (insertedRow) return normalizeShiftClosureRow({ ...fullRecord, ...insertedRow });
    }
  } catch {}

  return fullRecord;
}

const smartDaySyncLocks = new Map<string, Promise<{ activeShift: ActiveShiftSession; nextShiftFloat: number }>>();

/**
 * Smart automatic day-wise shift engine:
 * - Same calendar/business day close+reopen -> resumes the SAME shift seamlessly (never double-counted).
 * - Opened on next business day -> archives previous open day automatically & starts the new day.
 */
export async function ensureSmartDayShift(
  supabase: any,
  restId: string,
  opts?: { staffName?: string; defaultFloat?: number }
): Promise<{ activeShift: ActiveShiftSession; nextShiftFloat: number }> {
  const existingPromise = smartDaySyncLocks.get(restId);
  if (existingPromise) return existingPromise;

  const task = (async () => {
    const { activeShift, nextShiftFloat } = await syncActiveShiftFromCloud(supabase, restId);
    const todayKey = getBusinessDateKey(new Date());
    const fallbackFloat = nextShiftFloat ?? opts?.defaultFloat ?? 1500;
    const staff = opts?.staffName || "POS Counter";

    if (activeShift) {
      const shiftBizDate = activeShift.businessDate || getBusinessDateKey(activeShift.openedAt);
      if (shiftBizDate === todayKey) {
        if (activeShift.businessDate !== todayKey) {
          const normalized = { ...activeShift, businessDate: todayKey };
          saveActiveShiftLocal(restId, normalized);
          return { activeShift: normalized, nextShiftFloat: fallbackFloat };
        }
        return { activeShift, nextShiftFloat: fallbackFloat };
      }

      // Previous day remained open -> roll over cleanly to today without overwriting orders
      try {
        const cutoffIso = getBusinessDayStartIso(todayKey);
        const { data: prevOrders } = await supabase
          .from("orders")
          .select("total, payment_method, payment_status, status, note, discount_amount, created_at")
          .eq("restaurant_id", restId)
          .eq("payment_status", "PAID")
          .neq("status", "CANCELLED")
          .gte("created_at", activeShift.openedAt)
          .lt("created_at", cutoffIso);

        const breakdown = computeShiftSalesBreakdown(prevOrders || []);
        const mov = summarizeDrawerMovements(activeShift.movements);
        const expectedCash = Math.max(
          0,
          activeShift.openingFloat + breakdown.cashSales + mov.cashInTotal - mov.pettyOutTotal - mov.safeDropTotal
        );
        const keptFloat = Math.min(expectedCash, fallbackFloat);
        const handedOver = Math.max(0, expectedCash - keptFloat);

        const prevRecord: ExtendedShiftClosureRecord = {
          id: `day_${shiftBizDate.replace(/-/g, "")}`,
          restaurant_id: restId,
          business_date: shiftBizDate,
          closed_by: "Auto Day-Close",
          opened_by: activeShift.openedBy,
          opened_at: activeShift.openedAt,
          opening_float: activeShift.openingFloat,
          cash_sales: breakdown.cashSales,
          petty_cash_total: mov.pettyOutTotal,
          cash_in_total: mov.cashInTotal,
          safe_drop_total: mov.safeDropTotal,
          expected_cash: expectedCash,
          counted_cash: expectedCash,
          variance: 0,
          kept_in_drawer: keptFloat,
          handed_over_cash: handedOver,
          upi_total: breakdown.upiTotal,
          card_total: breakdown.cardTotal,
          gross_sales: breakdown.grossSales,
          discounts_total: breakdown.discountsTotal,
          order_count: breakdown.orderCount,
          blind_close: false,
          movements: activeShift.movements,
          notes: "Automatic next-day rollover",
          created_at: cutoffIso,
        };

        await saveDayClosureRecord(supabase, restId, prevRecord);
      } catch {}

      const freshToday = await startShiftSession(supabase, restId, {
        openingFloat: fallbackFloat,
        openedBy: staff,
        businessDate: todayKey,
        silent: true,
      });
      return { activeShift: freshToday, nextShiftFloat: fallbackFloat };
    }

    // No active shift -> check if today ALREADY has a closed day record (reopened same day!)
    try {
      const history = await loadShiftHistory(supabase, restId, 5);
      const todayClosed = history.find(
        (h) => (h.business_date || getBusinessDateKey(h.opened_at || h.created_at)) === todayKey
      );
      if (todayClosed) {
        const resumed: ActiveShiftSession = {
          id: `shf_${todayKey.replace(/-/g, "")}_resumed`,
          restaurantId: restId,
          businessDate: todayKey,
          status: "OPEN",
          openedAt: todayClosed.opened_at || todayClosed.created_at,
          openedBy: todayClosed.opened_by || staff,
          openingFloat: todayClosed.opening_float ?? fallbackFloat,
          movements: todayClosed.movements || [],
        };
        saveActiveShiftLocal(restId, resumed);
        void patchRestaurantBgConfig(supabase, restId, { activeShift: resumed });
        return { activeShift: resumed, nextShiftFloat: fallbackFloat };
      }
    } catch {}

    // First launch today -> silently start today's business day
    const startedToday = await startShiftSession(supabase, restId, {
      openingFloat: fallbackFloat,
      openedBy: staff,
      businessDate: todayKey,
      silent: true,
    });
    return { activeShift: startedToday, nextShiftFloat: fallbackFloat };
  })();

  smartDaySyncLocks.set(restId, task);
  try {
    return await task;
  } finally {
    smartDaySyncLocks.delete(restId);
  }
}
