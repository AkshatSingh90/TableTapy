import crypto from "crypto";
import { NextRequest, NextResponse } from "next/server";
import { createClient } from "@/utils/supabase/server";
import { extractPosTerminalCredentials } from "@/utils/adminConfig";
import { evaluateRestaurantAccount } from "@/utils/accountGate";
import { signTerminalSession, TERMINAL_COOKIE_NAME } from "@/utils/terminalSession";

export async function POST(req: NextRequest) {
  try {
    const body = await req.json().catch(() => ({}));
    const rawId = String(body?.terminalId || "").trim().toUpperCase();
    const rawPin = String(body?.pin || "").trim();

    if (!rawId || !/^[A-Z0-9-]{4,20}$/.test(rawId)) {
      return NextResponse.json(
        { error: "Enter a valid Terminal ID (for example, KUCH-7M4K)." },
        { status: 400 }
      );
    }

    if (!/^\d{4}$/.test(rawPin)) {
      return NextResponse.json(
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
      return NextResponse.json(
        { error: "Terminal ID not found. Check your Owner Admin Overview for the exact Terminal ID." },
        { status: 401 }
      );
    }

    const creds = extractPosTerminalCredentials(matched);
    if (!creds.pin || !/^\d{4}$/.test(creds.pin)) {
      return NextResponse.json(
        { error: "Terminal PIN is not set yet. Open Owner Admin Overview to generate a PIN." },
        { status: 401 }
      );
    }

    const providedBuf = Buffer.from(rawPin, "utf-8");
    const expectedBuf = Buffer.from(creds.pin, "utf-8");
    if (providedBuf.length !== expectedBuf.length || !crypto.timingSafeEqual(providedBuf, expectedBuf)) {
      return NextResponse.json(
        { error: "Incorrect 4-digit POS PIN. Check your Owner Admin Overview." },
        { status: 401 }
      );
    }

    const acctGate = evaluateRestaurantAccount(matched);
    if (acctGate.isLocked) {
      return NextResponse.json(
        { error: acctGate.reason || "This restaurant account is currently locked." },
        { status: 403 }
      );
    }

    const sessionToken = signTerminalSession(matched.id, creds.uid);
    const res = NextResponse.json({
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

    return res;
  } catch (err: any) {
    return NextResponse.json(
      { error: err?.message || "Failed to verify Terminal ID and PIN." },
      { status: 500 }
    );
  }
}

export async function DELETE() {
  const res = NextResponse.json({ ok: true });
  res.cookies.set(TERMINAL_COOKIE_NAME, "", {
    httpOnly: true,
    sameSite: "lax",
    path: "/",
    maxAge: 0,
  });
  return res;
}
