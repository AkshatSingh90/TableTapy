import crypto from "crypto";
import { NextRequest, NextResponse } from "next/server";
import { createClient } from "@/utils/supabase/server";
import { extractPosTerminalCredentials } from "@/utils/adminConfig";
import { evaluateRestaurantAccount } from "@/utils/accountGate";
import { signTerminalSession, TERMINAL_COOKIE_NAME } from "@/utils/terminalSession";
import { applyDesktopCorsHeaders, createCorsPreflightResponse, jsonWithCors } from "@/utils/cors";

export async function OPTIONS(req: NextRequest) {
  return createCorsPreflightResponse(req);
}

const MAX_PIN_ATTEMPTS = 5;
const MAX_IP_ATTEMPTS = 20;
const LOCKOUT_WINDOW_MS = 15 * 60 * 1000;

interface RateLimitEntry {
  count: number;
  resetAt: number;
}

const pinAttemptStore = new Map<string, RateLimitEntry>();

function getClientIp(req: NextRequest): string {
  const fwd = req.headers.get("x-forwarded-for") || "";
  if (fwd) return fwd.split(",")[0].trim();
  return req.headers.get("x-real-ip") || "unknown";
}

function checkRateLimit(key: string, maxAttempts: number): { blocked: boolean; retryMins: number } {
  const now = Date.now();
  const entry = pinAttemptStore.get(key);
  if (!entry || entry.resetAt <= now) {
    return { blocked: false, retryMins: 0 };
  }
  if (entry.count >= maxAttempts) {
    return { blocked: true, retryMins: Math.max(1, Math.ceil((entry.resetAt - now) / 60000)) };
  }
  return { blocked: false, retryMins: 0 };
}

function recordFailedAttempt(key: string): void {
  const now = Date.now();
  const entry = pinAttemptStore.get(key);
  if (!entry || entry.resetAt <= now) {
    pinAttemptStore.set(key, { count: 1, resetAt: now + LOCKOUT_WINDOW_MS });
  } else {
    entry.count += 1;
    pinAttemptStore.set(key, entry);
  }
}

export async function POST(req: NextRequest) {
  try {
    const body = await req.json().catch(() => ({}));
    const rawId = String(body?.terminalId || "").trim().toUpperCase();
    const rawPin = String(body?.pin || "").trim();
    const clientIp = getClientIp(req);
    const ipKey = `ip:${clientIp}`;
    const terminalKey = `term:${clientIp}:${rawId}`;

    const ipCheck = checkRateLimit(ipKey, MAX_IP_ATTEMPTS);
    if (ipCheck.blocked) {
      return jsonWithCors(req,
        { error: `Too many failed terminal logins. Try again in ${ipCheck.retryMins} minute(s).` },
        { status: 429 }
      );
    }

    if (rawId) {
      const termCheck = checkRateLimit(terminalKey, MAX_PIN_ATTEMPTS);
      if (termCheck.blocked) {
        return jsonWithCors(req,
          { error: `Too many wrong PIN attempts for ${rawId}. Locked for ${termCheck.retryMins} minute(s).` },
          { status: 429 }
        );
      }
    }

    if (!rawId || !/^[A-Z0-9-]{4,20}$/.test(rawId)) {
      return jsonWithCors(req,
        { error: "Enter a valid Terminal ID (for example, KUCH-7M4K)." },
        { status: 400 }
      );
    }

    if (!/^\d{4}$/.test(rawPin)) {
      return jsonWithCors(req,
        { error: "Enter the 4-digit Counter POS PIN." },
        { status: 400 }
      );
    }

    const supabase = await createClient();

    // Look up restaurant by POS_UID token in bg_pattern first
    const { data: candidates } = await supabase
      .from("restaurants")
      .select("id, name, slug, business_type, bg_pattern, bg_image, account_status, trial_ends_at, blocked_reason, subscription_plan")
      .ilike("bg_pattern", `%POS_UID:${rawId}%`)
      .limit(5);

    let matched: any = null;
    for (const row of candidates || []) {
      const creds = extractPosTerminalCredentials(row);
      if (creds.uid === rawId) {
        matched = row;
        break;
      }
    }

    // Fallback: inspect restaurants where bg_pattern was customized in Studio (posTerminalAccess stored in bg_image)
    if (!matched) {
      const { data: fallbackRows } = await supabase
        .from("restaurants")
        .select("id, name, slug, business_type, bg_pattern, bg_image, account_status, trial_ends_at, blocked_reason, subscription_plan")
        .ilike("bg_image", `%${rawId}%`)
        .limit(10);

      for (const row of fallbackRows || []) {
        const creds = extractPosTerminalCredentials(row);
        if (creds.uid === rawId) {
          matched = row;
          break;
        }
      }
    }

    if (!matched) {
      recordFailedAttempt(ipKey);
      recordFailedAttempt(terminalKey);
      return jsonWithCors(req,
        { error: "Terminal ID not found. Check your Owner Admin Overview for the exact Terminal ID." },
        { status: 401 }
      );
    }

    const creds = extractPosTerminalCredentials(matched);
    if (!creds.pin || !/^\d{4}$/.test(creds.pin)) {
      return jsonWithCors(req,
        { error: "Terminal PIN is not set yet. Open Owner Admin Overview to generate a PIN." },
        { status: 401 }
      );
    }

    const providedBuf = Buffer.from(rawPin, "utf-8");
    const expectedBuf = Buffer.from(creds.pin, "utf-8");
    if (providedBuf.length !== expectedBuf.length || !crypto.timingSafeEqual(providedBuf, expectedBuf)) {
      recordFailedAttempt(ipKey);
      recordFailedAttempt(terminalKey);
      return jsonWithCors(req,
        { error: "Incorrect 4-digit POS PIN. Check your Owner Admin Overview." },
        { status: 401 }
      );
    }

    pinAttemptStore.delete(terminalKey);

    const acctGate = evaluateRestaurantAccount(matched);
    if (acctGate.isLocked) {
      return jsonWithCors(req,
        { error: acctGate.reason || "This restaurant account is currently locked." },
        { status: 403 }
      );
    }

    const sessionToken = signTerminalSession(matched.id, creds.uid);
    const res = jsonWithCors(req, {
      restaurant: {
        id: matched.id,
        name: matched.name,
        slug: matched.slug,
        business_type: matched.business_type || "RESTAURANT",
      },
      terminalUid: creds.uid,
    });

    res.cookies.set(TERMINAL_COOKIE_NAME, sessionToken, {
      httpOnly: true,
      sameSite: "lax",
      path: "/",
      maxAge: 30 * 24 * 60 * 60,
    });

    return applyDesktopCorsHeaders(req, res);
  } catch (err: any) {
    return jsonWithCors(req,
      { error: err?.message || "Failed to verify Terminal ID and PIN." },
      { status: 500 }
    );
  }
}

export async function DELETE(req: NextRequest) {
  const res = jsonWithCors(req, { ok: true });
  res.cookies.set(TERMINAL_COOKIE_NAME, "", {
    httpOnly: true,
    sameSite: "lax",
    path: "/",
    maxAge: 0,
  });
  return res;
}
