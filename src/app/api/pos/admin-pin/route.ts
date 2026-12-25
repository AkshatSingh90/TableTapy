import crypto from "crypto";
import { NextRequest, NextResponse } from "next/server";
import { createClient } from "@/utils/supabase/server";
import { patchRestaurantBgConfig } from "@/utils/adminConfig";
import { createCorsPreflightResponse, jsonWithCors } from "@/utils/cors";

export async function OPTIONS(req: NextRequest) {
  return createCorsPreflightResponse(req);
}

const MAX_ATTEMPTS = 5;
const LOCK_MS = 10 * 60 * 1000;
const attemptMap = new Map<string, { count: number; resetAt: number }>();

function hashAdminPin(salt: string, pin: string): string {
  return crypto.createHash("sha256").update(`${salt}:${pin}`).digest("hex");
}

function getClientKey(req: NextRequest, restId: string): string {
  const ip = (req.headers.get("x-forwarded-for") || req.headers.get("x-real-ip") || "local").split(",")[0].trim();
  return `${restId}::${ip}`;
}

export async function POST(req: NextRequest) {
  try {
    const body = await req.json();
    const restaurantId = String(body?.restaurantId || "").trim();
    const pin = String(body?.pin || "").trim();

    if (!restaurantId || !/^\d{4}$/.test(pin)) {
      return jsonWithCors(req, { valid: false, error: "Invalid PIN format" }, { status: 400 });
    }

    const key = getClientKey(req, restaurantId);
    const now = Date.now();
    const tracker = attemptMap.get(key);
    if (tracker && tracker.resetAt > now && tracker.count >= MAX_ATTEMPTS) {
      const mins = Math.max(1, Math.ceil((tracker.resetAt - now) / 60000));
      return jsonWithCors(req,
        { valid: false, error: `Too many failed Admin PIN attempts. Wait ${mins} minute(s).` },
        { status: 429 }
      );
    }

    const supabase = await createClient();
    const { data: rest } = await supabase
      .from("restaurants")
      .select("id, bg_image")
      .eq("id", restaurantId)
      .maybeSingle();

    if (!rest) {
      return jsonWithCors(req, { valid: false, error: "Restaurant not found" }, { status: 404 });
    }

    let parsedBg: any = {};
    try {
      parsedBg = typeof rest.bg_image === "string" ? JSON.parse(rest.bg_image) : rest.bg_image || {};
    } catch {}

    const roleAccess = parsedBg?.roleAccess || {};
    let isValid = false;

    if (roleAccess.ownerLockPinHash && roleAccess.ownerLockPinSalt) {
      const candidateHash = hashAdminPin(String(roleAccess.ownerLockPinSalt), pin);
      const a = Buffer.from(candidateHash, "utf-8");
      const b = Buffer.from(String(roleAccess.ownerLockPinHash), "utf-8");
      isValid = a.length === b.length && crypto.timingSafeEqual(a, b);
    } else if (roleAccess.ownerLockPin && /^\d{4}$/.test(String(roleAccess.ownerLockPin))) {
      const a = Buffer.from(pin, "utf-8");
      const b = Buffer.from(String(roleAccess.ownerLockPin), "utf-8");
      isValid = a.length === b.length && crypto.timingSafeEqual(a, b);
    }

    if (!isValid) {
      const cur = !tracker || tracker.resetAt <= now ? { count: 1, resetAt: now + LOCK_MS } : { ...tracker, count: tracker.count + 1 };
      attemptMap.set(key, cur);
      return jsonWithCors(req, { valid: false, error: "Incorrect Admin PIN. Try again." }, { status: 401 });
    }

    attemptMap.delete(key);
    return jsonWithCors(req, { valid: true });
  } catch (err: any) {
    return jsonWithCors(req, { valid: false, error: err?.message || "Verification failed" }, { status: 500 });
  }
}

export async function PUT(req: NextRequest) {
  try {
    const body = await req.json();
    const restaurantId = String(body?.restaurantId || "").trim();
    const pin = String(body?.pin || "").trim();
    if (!restaurantId || !/^\d{4}$/.test(pin)) {
      return jsonWithCors(req, { error: "Admin PIN must be 4 digits." }, { status: 400 });
    }

    const supabase = await createClient();
    const salt = crypto.randomBytes(16).toString("hex");
    const hash = hashAdminPin(salt, pin);

    const { error } = await patchRestaurantBgConfig(supabase, restaurantId, {
      roleAccess: {
        ownerLockPinHash: hash,
        ownerLockPinSalt: salt,
        ownerLockPinConfigured: true,
        updatedAt: new Date().toISOString(),
      },
    });
    if (error) {
      return jsonWithCors(req, { error: error.message }, { status: 500 });
    }
    return jsonWithCors(req, { ok: true });
  } catch (err: any) {
    return jsonWithCors(req, { error: err?.message || "Failed to save PIN" }, { status: 500 });
  }
}
