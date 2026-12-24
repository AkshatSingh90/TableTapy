import { NextRequest, NextResponse } from "next/server";

/**
 * Multi-Terminal LAN Sync Hub (Peer Relay)
 *
 * When a restaurant runs TableTapy locally on its POS machine/server (`http://<LAN-IP>:3000`)
 * and ISP internet drops, Counter POS, Kitchen KDS, and Waiter Captain devices on the same
 * Wi-Fi LAN push & pull active orders via this lightweight hub without needing Supabase cloud.
 */

interface LanOrderPacket {
  id: string;
  restaurant_id: string;
  table_no?: string;
  status?: string;
  payment_status?: string;
  total?: number;
  items_json?: any[];
  note?: string;
  customer_name?: string;
  customer_phone?: string;
  created_at?: string;
  updatedAtMs: number;
}

const lanOrderStore = new Map<string, Map<string, LanOrderPacket>>();
const MAX_ORDERS_PER_RESTAURANT = 250;
const STALE_TTL_MS = 12 * 60 * 60 * 1000;

function getBucket(restaurantId: string): Map<string, LanOrderPacket> {
  let bucket = lanOrderStore.get(restaurantId);
  if (!bucket) {
    bucket = new Map();
    lanOrderStore.set(restaurantId, bucket);
  }
  const cutoff = Date.now() - STALE_TTL_MS;
  for (const [id, ord] of bucket.entries()) {
    if ((ord.updatedAtMs || 0) < cutoff) {
      bucket.delete(id);
    }
  }
  return bucket;
}

export async function GET(req: NextRequest) {
  const { searchParams } = new URL(req.url);
  const restaurantId = (searchParams.get("restaurantId") || "").trim();
  const since = Number(searchParams.get("since") || 0);

  if (!restaurantId) {
    return NextResponse.json({ error: "restaurantId required" }, { status: 400 });
  }

  const bucket = getBucket(restaurantId);
  const orders = Array.from(bucket.values())
    .filter((o) => !since || o.updatedAtMs > since)
    .sort((a, b) => (b.updatedAtMs || 0) - (a.updatedAtMs || 0));

  return NextResponse.json({
    ok: true,
    serverTimeMs: Date.now(),
    orders,
  });
}

export async function POST(req: NextRequest) {
  try {
    const body = await req.json();
    const restaurantId = String(body?.restaurantId || "").trim();
    const incoming: any[] = Array.isArray(body?.orders)
      ? body.orders
      : body?.order
        ? [body.order]
        : [];

    if (!restaurantId) {
      return NextResponse.json({ error: "restaurantId required" }, { status: 400 });
    }

    const bucket = getBucket(restaurantId);
    const now = Date.now();

    for (const raw of incoming) {
      const id = String(raw?.id || "").trim();
      if (!id) continue;
      const existing = bucket.get(id);
      const nextTs = Number(raw?.updatedAtMs || now);
      if (!existing || nextTs >= existing.updatedAtMs) {
        bucket.set(id, {
          ...raw,
          id,
          restaurant_id: restaurantId,
          updatedAtMs: nextTs,
        });
      }
    }

    if (bucket.size > MAX_ORDERS_PER_RESTAURANT) {
      const sorted = Array.from(bucket.values()).sort((a, b) => b.updatedAtMs - a.updatedAtMs);
      bucket.clear();
      for (const keep of sorted.slice(0, MAX_ORDERS_PER_RESTAURANT)) {
        bucket.set(keep.id, keep);
      }
    }

    return NextResponse.json({
      ok: true,
      serverTimeMs: now,
      count: bucket.size,
    });
  } catch (err: any) {
    return NextResponse.json(
      { ok: false, error: err?.message || "Invalid LAN sync payload" },
      { status: 400 }
    );
  }
}
