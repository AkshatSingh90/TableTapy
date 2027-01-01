import { NextRequest, NextResponse } from "next/server";
import { createClient as createSupabaseClient } from "@supabase/supabase-js";
import { getSupabaseAdmin } from "@/lib/supabaseAdmin";

export const runtime = "nodejs";

function detectDeviceType(userAgent: string): "iOS" | "Android" | "Mobile" | "Desktop" {
  const ua = userAgent.toLowerCase();
  if (/iphone|ipad|ipod/.test(ua)) return "iOS";
  if (/android/.test(ua)) return "Android";
  if (/mobile|tablet/.test(ua)) return "Mobile";
  return "Desktop";
}

function getScanClient() {
  try {
    if (process.env.SUPABASE_SERVICE_ROLE_KEY) {
      return getSupabaseAdmin();
    }
  } catch {}

  const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const anonKey = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY;
  if (!url || !anonKey) return null;
  return createSupabaseClient(url, anonKey, {
    auth: { persistSession: false, autoRefreshToken: false },
  });
}

/**
 * Logs a verified QR/menu scan into `qr_scans` without impacting customer menu load time.
 */
export async function POST(req: NextRequest) {
  try {
    const body = await req.json().catch(() => ({}));
    const restaurantId = String(body?.restaurantId || "").trim();
    const locationId = String(body?.locationId || "").trim();
    const secureCode = String(body?.secureCode || "").trim();
    const tableName = String(body?.tableName || "").trim();
    const source = String(body?.source || "QR").trim().toUpperCase().slice(0, 24) || "QR";

    if (!restaurantId) {
      return NextResponse.json({ ok: false, error: "restaurantId is required." }, { status: 400 });
    }

    const client = getScanClient();
    if (!client) {
      return NextResponse.json({ ok: true, skipped: true });
    }

    // Confirm location belongs to restaurant before inserting scan telemetry
    if (locationId || secureCode) {
      let locQuery = client
        .from("locations")
        .select("id, restaurant_id, name, secure_code")
        .eq("restaurant_id", restaurantId);
      if (locationId) {
        locQuery = locQuery.eq("id", locationId);
      } else {
        locQuery = locQuery.eq("secure_code", secureCode);
      }
      const { data: matchedLoc } = await locQuery.maybeSingle();
      if (!matchedLoc) {
        return NextResponse.json({ ok: false, error: "Invalid restaurant location." }, { status: 404 });
      }
    }

    const userAgent = req.headers.get("user-agent") || "";
    const deviceType = detectDeviceType(userAgent);

    const { error } = await client.from("qr_scans").insert({
      restaurant_id: restaurantId,
      location_id: locationId || null,
      secure_code: secureCode || null,
      table_name: tableName || null,
      source,
      device_type: deviceType,
      user_agent: userAgent.slice(0, 240) || null,
    });

    if (error) {
      return NextResponse.json({ ok: true, skipped: true, reason: error.message });
    }

    return NextResponse.json({ ok: true });
  } catch (err: any) {
    return NextResponse.json({ ok: true, skipped: true, reason: err?.message || "scan ignored" });
  }
}
