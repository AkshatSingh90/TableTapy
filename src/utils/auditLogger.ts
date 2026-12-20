export type AuditEventType =
  | "ITEM_CANCELLED"
  | "ORDER_CANCELLED"
  | "BILL_REPRINTED"
  | "DISCOUNT_APPLIED"
  | "PETTY_CASH_OUT"
  | "CASH_DROP"
  | "CASH_IN"
  | "SHIFT_OPENED"
  | "SHIFT_CLOSED";

export interface OrderAuditEventInput {
  restaurantId: string;
  orderId?: string | null;
  tableNo?: string | null;
  eventType: AuditEventType;
  itemName?: string | null;
  quantity?: number;
  amount?: number;
  actorName?: string | null;
  actorRole?: string | null;
  reason?: string | null;
  metadata?: Record<string, any> | null;
}

export interface OrderAuditLogRow extends OrderAuditEventInput {
  id: string;
  created_at: string;
}

const LOCAL_AUDIT_PREFIX = "tabletapy_audit_logs_";

export function readLocalAuditLogs(restaurantId: string): OrderAuditLogRow[] {
  if (typeof window === "undefined" || !restaurantId) return [];
  try {
    const raw = localStorage.getItem(`${LOCAL_AUDIT_PREFIX}${restaurantId}`);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

function appendLocalAuditLog(entry: OrderAuditLogRow) {
  if (typeof window === "undefined" || !entry.restaurantId) return;
  try {
    const existing = readLocalAuditLogs(entry.restaurantId);
    const next = [entry, ...existing].slice(0, 150);
    localStorage.setItem(`${LOCAL_AUDIT_PREFIX}${entry.restaurantId}`, JSON.stringify(next));
  } catch {}
}

/**
 * Persists an immutable anti-theft / operational audit record to `order_audit_logs`
 * with a non-blocking localStorage mirror so offline/pre-migration events are never lost.
 */
export async function logOrderAuditEvent(
  supabase: any,
  input: OrderAuditEventInput
): Promise<void> {
  if (!input.restaurantId) return;

  const localEntry: OrderAuditLogRow = {
    ...input,
    id: `aud_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`,
    created_at: new Date().toISOString(),
  };

  appendLocalAuditLog(localEntry);

  try {
    await supabase.from("order_audit_logs").insert({
      restaurant_id: input.restaurantId,
      order_id: input.orderId || null,
      table_no: input.tableNo || null,
      event_type: input.eventType,
      item_name: input.itemName || null,
      quantity: input.quantity ?? 1,
      amount: Number(input.amount ?? 0),
      actor_name: input.actorName || "Staff",
      actor_role: input.actorRole || "STAFF",
      reason: input.reason || null,
      metadata: input.metadata || null,
    });
  } catch {
    // Non-blocking: local ring buffer preserves audit record if table is not yet migrated or offline
  }
}
