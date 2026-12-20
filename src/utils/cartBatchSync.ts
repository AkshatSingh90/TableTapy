/**
 * Shared Cart Batch & Idempotency Helpers
 *
 * Keeps multi-guest QR table ordering, collaborative cart syncing, and
 * duplicate-insert collision recovery strictly deterministic across devices.
 */

export interface CollaborativeCartEntry {
  item: {
    id?: string;
    name?: string;
    portionName?: string;
    notes?: string;
    basePrice?: number;
    [key: string]: any;
  };
  price: number;
  quantity?: number;
  notes?: string;
  _lineId?: string;
  _addedBy?: string;
}

/** Generate a valid RFC4122 UUID v4 suitable for Postgres UUID columns. */
export function generateBatchUuid(): string {
  if (typeof crypto !== "undefined" && typeof crypto.randomUUID === "function") {
    return crypto.randomUUID();
  }
  return "xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx".replace(/[xy]/g, (c) => {
    const r = (Math.random() * 16) | 0;
    const v = c === "x" ? r : (r & 0x3) | 0x8;
    return v.toString(16);
  });
}

/**
 * Canonical signature for a single cart entry, including variant/portion,
 * price, and custom prep notes so different variations are never conflated.
 */
export function getCartLineSignature(entry: any): string {
  const idPart = String(entry?.item?.id || entry?.item?.name || "item").trim();
  const namePart = String(entry?.item?.name || entry?.name || "").trim().toLowerCase();
  const portionPart = String(entry?.item?.portionName || "").trim().toLowerCase();
  const pricePart = Number(entry?.price ?? entry?.item?.basePrice ?? 0).toFixed(2);
  const notesPart = String(entry?.item?.notes || entry?.notes || entry?.note || "")
    .trim()
    .toLowerCase();
  return `${idPart}::${namePart}::${portionPart}::${pricePart}::${notesPart}`;
}

/** Ensure every cart item carries a stable unique _lineId for CRDT-lite merges. */
export function ensureCartLineIds<T extends CollaborativeCartEntry>(
  entries: T[],
  addedBy?: string
): T[] {
  return (entries || []).map((entry) => {
    if (entry._lineId) return entry;
    return {
      ...entry,
      _lineId: generateBatchUuid(),
      ...(addedBy && !entry._addedBy ? { _addedBy: addedBy } : {}),
    };
  });
}

/**
 * Multiset subtraction used after a Postgres 23505 collision on `orders.id`:
 * removes every item that was already committed in the winning guest's order,
 * preserving any extra items the colliding peer added right before submitting.
 */
export function subtractWinningItemsFromCart<T extends CollaborativeCartEntry>(
  localCart: T[],
  winningItems: any[]
): T[] {
  if (!Array.isArray(localCart) || localCart.length === 0) return [];
  if (!Array.isArray(winningItems) || winningItems.length === 0) return localCart;

  const remainingWinning = new Map<string, number>();
  const winningLineIds = new Set<string>();

  for (const w of winningItems) {
    if (w?._lineId) winningLineIds.add(String(w._lineId));
    const sig = getCartLineSignature(w);
    const qty = Math.max(1, Number(w?.quantity || 1));
    remainingWinning.set(sig, (remainingWinning.get(sig) || 0) + qty);
  }

  const leftover: T[] = [];
  for (const local of localCart) {
    if (local._lineId && winningLineIds.has(String(local._lineId))) {
      winningLineIds.delete(String(local._lineId));
      const sig = getCartLineSignature(local);
      const cur = remainingWinning.get(sig) || 0;
      if (cur > 0) remainingWinning.set(sig, cur - 1);
      continue;
    }

    const sig = getCartLineSignature(local);
    const count = remainingWinning.get(sig) || 0;
    if (count > 0) {
      remainingWinning.set(sig, count - 1);
    } else {
      leftover.push(local);
    }
  }
  return leftover;
}

/**
 * Delta-safe merge for concurrent `add_items` broadcasts:
 * unions incoming items missing by `_lineId` without clobbering items added locally at the same instant.
 */
export function mergeIncomingAddedItems<T extends CollaborativeCartEntry>(
  currentCart: T[],
  addedItems: T[]
): T[] {
  if (!Array.isArray(addedItems) || addedItems.length === 0) return currentCart;
  const seen = new Set(
    currentCart.map((c) => c._lineId).filter((id): id is string => Boolean(id))
  );
  const next = [...currentCart];
  for (const item of addedItems) {
    if (item._lineId && seen.has(item._lineId)) continue;
    const stamped = item._lineId ? item : { ...item, _lineId: generateBatchUuid() };
    seen.add(stamped._lineId!);
    next.push(stamped);
  }
  return next;
}

/**
 * Delta-safe removal for `remove_items` broadcasts:
 * removes exact `_lineId`s first, falling back to a single matching signature if `_lineId` is absent.
 */
export function applyIncomingRemovals<T extends CollaborativeCartEntry>(
  currentCart: T[],
  removedLineIds: string[] = [],
  removedSignatures: string[] = []
): T[] {
  let next = [...currentCart];
  if (removedLineIds.length > 0) {
    const idSet = new Set(removedLineIds);
    const beforeLen = next.length;
    next = next.filter((c) => !c._lineId || !idSet.has(c._lineId));
    if (next.length !== beforeLen) return next;
  }

  for (const sig of removedSignatures) {
    const idx = next.findIndex((c) => getCartLineSignature(c) === sig);
    if (idx !== -1) next.splice(idx, 1);
  }
  return next;
}

/** Normalize PostgreSQL unique-violation errors across Supabase PostgREST shapes. */
export function isDuplicateOrderKeyError(err: any): boolean {
  if (!err) return false;
  const code = String(err.code || "");
  const msg = String(err.message || err.details || "").toLowerCase();
  return (
    code === "23505" ||
    msg.includes("duplicate key") ||
    msg.includes("orders_pkey") ||
    msg.includes("unique constraint")
  );
}
