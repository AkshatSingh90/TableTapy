import { NextRequest, NextResponse } from "next/server";
import { createClient as createSupabaseClient } from "@supabase/supabase-js";

const PUBLIC_RESTAURANT_SELECT =
  "id, name, slug, business_type, logo_url, bg_color, bg_image, primary_color, card_style, font, radius, menu_layout, account_status, trial_ends_at, blocked_reason, subscription_plan";

const PUBLIC_LOCATION_SELECT =
  "id, restaurant_id, type, name, secure_code, created_at";

const PUBLIC_MENU_ITEM_SELECT =
  "id, restaurant_id, name, category, subcategory, base_price, description, is_veg, is_available, created_at";

function sanitizePublicBgImage(bgImage: unknown): string | null {
  if (!bgImage) return null;
  try {
    const parsed =
      typeof bgImage === "string"
        ? bgImage.trim().startsWith("{")
          ? JSON.parse(bgImage)
          : null
        : typeof bgImage === "object"
        ? (bgImage as Record<string, unknown>)
        : null;

    if (!parsed) {
      return typeof bgImage === "string" && /^https?:\/\//i.test(bgImage.trim())
        ? bgImage.trim()
        : null;
    }

    const sanitized = { ...parsed };
    delete sanitized.posTerminalAccess;
    delete sanitized.itemCosts;
    return JSON.stringify(sanitized);
  } catch {
    return null;
  }
}

export async function GET(req: NextRequest) {
  const supabaseUrl = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const supabaseKey = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY;
  if (!supabaseUrl || !supabaseKey) {
    return NextResponse.json({ error: "Supabase not configured" }, { status: 500 });
  }

  const search = req.nextUrl.searchParams;
  const domain = (search.get("domain") || "")
    .replace(".localhost:3000", "")
    .replace(".tabletapy.in", "")
    .replace(".tabletapy.online", "")
    .replace(".tabletapy.com", "")
    .trim();
  const locationCode = (search.get("locationCode") || "").trim();

  if (!locationCode) {
    return NextResponse.json({ error: "locationCode is required" }, { status: 400 });
  }

  const supabase = createSupabaseClient(supabaseUrl, supabaseKey, {
    auth: { persistSession: false, autoRefreshToken: false },
  });

  let rest: any = null;
  let loc: any = null;

  if (domain && domain !== "localhost" && domain !== "direct") {
    const { data: r } = await supabase
      .from("restaurants")
      .select(PUBLIC_RESTAURANT_SELECT)
      .eq("slug", domain)
      .maybeSingle();

    if (r) {
      rest = r;
      const { data: l } = await supabase
        .from("locations")
        .select(PUBLIC_LOCATION_SELECT)
        .eq("restaurant_id", r.id)
        .eq("secure_code", locationCode)
        .maybeSingle();
      if (l) loc = l;
    }
  }

  if (!loc) {
    const { data: l } = await supabase
      .from("locations")
      .select(PUBLIC_LOCATION_SELECT)
      .eq("secure_code", locationCode)
      .maybeSingle();

    if (l) {
      loc = l;
      if (!rest || rest.id !== l.restaurant_id) {
        const { data: r } = await supabase
          .from("restaurants")
          .select(PUBLIC_RESTAURANT_SELECT)
          .eq("id", l.restaurant_id)
          .maybeSingle();
        if (r) rest = r;
      }
    }
  }

  if (!rest || !loc) {
    return NextResponse.json({ error: "Table or Menu not found" }, { status: 404 });
  }

  const [{ data: menuItems }, { data: recentOrders }] = await Promise.all([
    supabase
      .from("menu_items_v2")
      .select(PUBLIC_MENU_ITEM_SELECT)
      .eq("restaurant_id", rest.id)
      .eq("is_available", true)
      .order("created_at", { ascending: true }),
    supabase
      .from("orders")
      .select("items_json")
      .eq("restaurant_id", rest.id)
      .neq("status", "CANCELLED")
      .order("created_at", { ascending: false })
      .limit(120),
  ]);

  // Aggregate real non-PII item counts for subtle social proof tags on the menu
  const itemOrderCounts: Record<string, number> = {};
  for (const ord of recentOrders || []) {
    const entries = Array.isArray(ord?.items_json) ? ord.items_json : [];
    for (const entry of entries) {
      const rawName = String(entry?.item?.name || entry?.name || "").trim();
      if (!rawName) continue;
      const baseName = rawName.replace(/\s*\([^)]*\)\s*$/, "").trim().toLowerCase();
      if (!baseName) continue;
      const qty = Math.max(1, Number(entry?.quantity || 1));
      itemOrderCounts[baseName] = (itemOrderCounts[baseName] || 0) + qty;
    }
  }

  const safeRestaurant = {
    ...rest,
    bg_image: sanitizePublicBgImage(rest.bg_image),
  };

  return NextResponse.json(
    {
      restaurant: safeRestaurant,
      location: loc,
      menuItems: menuItems || [],
      itemOrderCounts,
    },
    {
      headers: {
        "Cache-Control": "public, s-maxage=45, stale-while-revalidate=180",
      },
    }
  );
}
