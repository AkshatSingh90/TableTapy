/**
 * Supply Chain & Central Kitchen Data Layer
 *
 * Keeps Website Back-Office (`/admin/inventory`) and Floor Operations (`/dashboard/inventory`)
 * cleanly separated yet instantly synchronized via Supabase (`vendors`, `purchase_orders`,
 * `stock_transfers`, `batch_production_logs`) with localStorage fallback if SQL hasn't run yet.
 */

export interface VendorRecord {
  id: string;
  restaurant_id: string;
  name: string;
  contact_person?: string;
  phone?: string;
  email?: string;
  gstin?: string;
  payment_terms?: string;
  categories?: string[];
  is_active: boolean;
  created_at: string;
}

export interface PoLineItem {
  materialId: string;
  materialName: string;
  vendorUnit: string;
  storageUnit: string;
  vendorToStorage: number;
  orderedQty: number; // in vendor units
  unitCost: number;   // cost per vendor unit
  receivedQty?: number;
  actualUnitCost?: number;
}

export interface PurchaseOrderRecord {
  id: string;
  restaurant_id: string;
  vendor_id?: string | null;
  vendor_name: string;
  po_number: string;
  status: "DRAFT" | "ORDERED" | "PARTIAL" | "RECEIVED" | "CANCELLED";
  expected_date?: string;
  notes?: string;
  items_json: PoLineItem[];
  estimated_total: number;
  received_total: number;
  grn_number?: string;
  received_by?: string;
  received_at?: string;
  created_at: string;
}

export interface TransferLineItem {
  materialId: string;
  materialName: string;
  storageUnit: string;
  qty: number; // in storage units
  unitCost: number;
}

export interface StockTransferRecord {
  id: string;
  from_restaurant_id: string;
  from_restaurant_name?: string;
  to_restaurant_id: string;
  to_restaurant_name?: string;
  transfer_number: string;
  status: "DISPATCHED" | "RECEIVED" | "CANCELLED";
  items_json: TransferLineItem[];
  total_value: number;
  notes?: string;
  created_by?: string;
  received_by?: string;
  received_at?: string;
  created_at: string;
}

export interface BatchIngredientUsage {
  materialId: string;
  materialName: string;
  qty: number; // in storage units
  storageUnit: string;
}

export interface BatchProductionLogRecord {
  id: string;
  restaurant_id: string;
  output_material_id: string;
  output_material_name: string;
  produced_qty: number;
  storage_unit: string;
  ingredients_used_json: BatchIngredientUsage[];
  batch_cost: number;
  cooked_by?: string;
  created_at: string;
}

const VENDORS_LS_PREFIX = "tabletapy_vendors_v1_";
const POS_LS_PREFIX = "tabletapy_po_v1_";
const TRANSFERS_LS_KEY = "tabletapy_stock_transfers_v1";
const BATCHES_LS_PREFIX = "tabletapy_batches_v1_";

function readLs<T>(key: string): T[] {
  if (typeof window === "undefined") return [];
  try {
    const raw = localStorage.getItem(key);
    return raw ? (JSON.parse(raw) as T[]) : [];
  } catch {
    return [];
  }
}

function writeLs<T>(key: string, rows: T[]) {
  if (typeof window === "undefined") return;
  try {
    localStorage.setItem(key, JSON.stringify(rows.slice(0, 300)));
  } catch {}
}

export async function loadVendors(supabase: any, restaurantId: string): Promise<VendorRecord[]> {
  const local = readLs<VendorRecord>(`${VENDORS_LS_PREFIX}${restaurantId}`);
  try {
    const { data, error } = await supabase
      .from("vendors")
      .select("*")
      .eq("restaurant_id", restaurantId)
      .order("name");
    if (!error && Array.isArray(data)) {
      writeLs(`${VENDORS_LS_PREFIX}${restaurantId}`, data);
      return data as VendorRecord[];
    }
  } catch {}
  return local;
}

export async function createVendor(
  supabase: any,
  payload: Omit<VendorRecord, "id" | "created_at">
): Promise<VendorRecord> {
  const fallback: VendorRecord = {
    ...payload,
    id: `ven_${Date.now()}`,
    created_at: new Date().toISOString(),
  };
  try {
    const { data, error } = await supabase.from("vendors").insert(payload).select().single();
    if (!error && data) {
      const next = [data as VendorRecord, ...readLs<VendorRecord>(`${VENDORS_LS_PREFIX}${payload.restaurant_id}`)];
      writeLs(`${VENDORS_LS_PREFIX}${payload.restaurant_id}`, next);
      return data as VendorRecord;
    }
  } catch {}
  const next = [fallback, ...readLs<VendorRecord>(`${VENDORS_LS_PREFIX}${payload.restaurant_id}`)];
  writeLs(`${VENDORS_LS_PREFIX}${payload.restaurant_id}`, next);
  return fallback;
}

export async function loadPurchaseOrders(
  supabase: any,
  restaurantId: string
): Promise<PurchaseOrderRecord[]> {
  const local = readLs<PurchaseOrderRecord>(`${POS_LS_PREFIX}${restaurantId}`);
  try {
    const { data, error } = await supabase
      .from("purchase_orders")
      .select("*")
      .eq("restaurant_id", restaurantId)
      .order("created_at", { ascending: false })
      .limit(250);
    if (!error && Array.isArray(data)) {
      writeLs(`${POS_LS_PREFIX}${restaurantId}`, data);
      return data as PurchaseOrderRecord[];
    }
  } catch {}
  return local;
}

export async function createPurchaseOrder(
  supabase: any,
  payload: Omit<PurchaseOrderRecord, "id" | "created_at">
): Promise<PurchaseOrderRecord> {
  const fallback: PurchaseOrderRecord = {
    ...payload,
    id: `po_${Date.now()}`,
    created_at: new Date().toISOString(),
  };
  try {
    const { data, error } = await supabase.from("purchase_orders").insert(payload).select().single();
    if (!error && data) {
      const next = [data as PurchaseOrderRecord, ...readLs<PurchaseOrderRecord>(`${POS_LS_PREFIX}${payload.restaurant_id}`)];
      writeLs(`${POS_LS_PREFIX}${payload.restaurant_id}`, next);
      return data as PurchaseOrderRecord;
    }
  } catch {}
  const next = [fallback, ...readLs<PurchaseOrderRecord>(`${POS_LS_PREFIX}${payload.restaurant_id}`)];
  writeLs(`${POS_LS_PREFIX}${payload.restaurant_id}`, next);
  return fallback;
}

export async function markPurchaseOrderReceived(
  supabase: any,
  restaurantId: string,
  poId: string,
  updates: {
    items_json: PoLineItem[];
    received_total: number;
    grn_number: string;
    received_by: string;
  }
): Promise<void> {
  const nowIso = new Date().toISOString();
  const local = readLs<PurchaseOrderRecord>(`${POS_LS_PREFIX}${restaurantId}`).map((p) =>
    p.id === poId ? { ...p, ...updates, status: "RECEIVED" as const, received_at: nowIso } : p
  );
  writeLs(`${POS_LS_PREFIX}${restaurantId}`, local);
  try {
    await supabase
      .from("purchase_orders")
      .update({ ...updates, status: "RECEIVED", received_at: nowIso })
      .eq("id", poId)
      .eq("restaurant_id", restaurantId);
  } catch {}
}

export async function loadStockTransfersForOutlets(
  supabase: any,
  outletIds: string[]
): Promise<StockTransferRecord[]> {
  const cleanIds = outletIds.filter(Boolean);
  const local = readLs<StockTransferRecord>(TRANSFERS_LS_KEY).filter(
    (t) => cleanIds.includes(t.from_restaurant_id) || cleanIds.includes(t.to_restaurant_id)
  );
  if (cleanIds.length === 0) return local;
  try {
    const orFilter = `from_restaurant_id.in.(${cleanIds.join(",")}),to_restaurant_id.in.(${cleanIds.join(",")})`;
    const { data, error } = await supabase
      .from("stock_transfers")
      .select("*")
      .or(orFilter)
      .order("created_at", { ascending: false })
      .limit(200);
    if (!error && Array.isArray(data)) {
      writeLs(TRANSFERS_LS_KEY, data);
      return data as StockTransferRecord[];
    }
  } catch {}
  return local;
}

export async function createStockTransfer(
  supabase: any,
  payload: Omit<StockTransferRecord, "id" | "created_at">
): Promise<StockTransferRecord> {
  const fallback: StockTransferRecord = {
    ...payload,
    id: `tr_${Date.now()}`,
    created_at: new Date().toISOString(),
  };
  try {
    const { data, error } = await supabase.from("stock_transfers").insert(payload).select().single();
    if (!error && data) {
      writeLs(TRANSFERS_LS_KEY, [data as StockTransferRecord, ...readLs<StockTransferRecord>(TRANSFERS_LS_KEY)]);
      return data as StockTransferRecord;
    }
  } catch {}
  writeLs(TRANSFERS_LS_KEY, [fallback, ...readLs<StockTransferRecord>(TRANSFERS_LS_KEY)]);
  return fallback;
}

export async function markStockTransferReceived(
  supabase: any,
  transferId: string,
  receivedBy: string
): Promise<void> {
  const nowIso = new Date().toISOString();
  const next = readLs<StockTransferRecord>(TRANSFERS_LS_KEY).map((t) =>
    t.id === transferId ? { ...t, status: "RECEIVED" as const, received_by: receivedBy, received_at: nowIso } : t
  );
  writeLs(TRANSFERS_LS_KEY, next);
  try {
    await supabase
      .from("stock_transfers")
      .update({ status: "RECEIVED", received_by: receivedBy, received_at: nowIso })
      .eq("id", transferId);
  } catch {}
}

export async function saveBatchProductionLog(
  supabase: any,
  payload: Omit<BatchProductionLogRecord, "id" | "created_at">
): Promise<BatchProductionLogRecord> {
  const fallback: BatchProductionLogRecord = {
    ...payload,
    id: `bat_${Date.now()}`,
    created_at: new Date().toISOString(),
  };
  try {
    const { data, error } = await supabase.from("batch_production_logs").insert(payload).select().single();
    if (!error && data) {
      const next = [data as BatchProductionLogRecord, ...readLs<BatchProductionLogRecord>(`${BATCHES_LS_PREFIX}${payload.restaurant_id}`)];
      writeLs(`${BATCHES_LS_PREFIX}${payload.restaurant_id}`, next);
      return data as BatchProductionLogRecord;
    }
  } catch {}
  writeLs(`${BATCHES_LS_PREFIX}${payload.restaurant_id}`, [
    fallback,
    ...readLs<BatchProductionLogRecord>(`${BATCHES_LS_PREFIX}${payload.restaurant_id}`),
  ]);
  return fallback;
}
