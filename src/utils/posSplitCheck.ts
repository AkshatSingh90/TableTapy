/**
 * Pure domain helpers for TableTapy POS check splitting (Equal & By-Item sub-checks).
 * Extracted from POS screen so billing math can be unit-tested independently.
 */

export interface OrderRoundInput {
  id: string;
  table_no: string;
  items_json: any[];
  total: number;
  note?: string | null;
  status?: string;
}

export interface FlattenedTableItem {
  key: string;
  orderId: string;
  itemIndex: number;
  name: string;
  quantity: number;
  price: number;
  rawItem: any;
}

export interface SplitMutationPlan {
  movedItems: any[];
  movedSubtotal: number;
  ordersToCancel: Array<{ id: string; nextNote: string }>;
  ordersToShrink: Array<{ id: string; remainingItems: any[]; nextTotal: number }>;
}

/**
 * Computes which items move into a new settled/active sub-check and how each source
 * order round on the table must be updated (either shrunk or cancelled when empty).
 */
export function buildByItemSplitPlan(params: {
  orders: OrderRoundInput[];
  selectedKeys: Set<string>;
  splitLabel?: string;
}): SplitMutationPlan {
  const { orders, selectedKeys, splitLabel = "SPLIT_CHECK" } = params;
  const movedItems: any[] = [];
  const ordersToCancel: Array<{ id: string; nextNote: string }> = [];
  const ordersToShrink: Array<{ id: string; remainingItems: any[]; nextTotal: number }> = [];

  for (const ord of orders) {
    const items = Array.isArray(ord.items_json) ? ord.items_json : [];
    const remainingItems: any[] = [];
    let touched = false;

    items.forEach((raw, idx) => {
      const candidateKey = `${ord.id}-${idx}`;
      if (selectedKeys.has(candidateKey)) {
        touched = true;
        movedItems.push(raw);
      } else {
        remainingItems.push(raw);
      }
    });

    if (!touched) continue;

    if (remainingItems.length === 0) {
      ordersToCancel.push({
        id: ord.id,
        nextNote: `${ord.note || ""} [${splitLabel}]`.trim(),
      });
    } else {
      const nextTotal =
        Math.round(
          remainingItems.reduce(
            (sum, it) => sum + Number(it?.price ?? it?.item?.basePrice ?? 0) * Number(it?.quantity || 1),
            0
          ) * 100
        ) / 100;
      ordersToShrink.push({ id: ord.id, remainingItems, nextTotal });
    }
  }

  const movedSubtotal =
    Math.round(
      movedItems.reduce(
        (sum, it) => sum + Number(it?.price ?? it?.item?.basePrice ?? 0) * Number(it?.quantity || 1),
        0
      ) * 100
    ) / 100;

  return {
    movedItems,
    movedSubtotal,
    ordersToCancel,
    ordersToShrink,
  };
}

export function splitAmountEvenly(totalAmount: number, ways: number): number[] {
  const safeWays = Math.max(1, Math.min(20, Math.floor(ways || 1)));
  const totalPaise = Math.round((Number(totalAmount) || 0) * 100);
  const base = Math.floor(totalPaise / safeWays);
  const remainder = totalPaise - base * safeWays;
  return Array.from({ length: safeWays }, (_, idx) => (base + (idx < remainder ? 1 : 0)) / 100);
}
