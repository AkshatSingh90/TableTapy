import crypto from "node:crypto";
import { NextRequest, NextResponse } from "next/server";
import { requireFounderContext, safeAdminSelect, logFounderAudit } from "@/lib/founderServer";
import {
  buildRestaurantXrayAnalytics,
  computeRestaurantTelemetry,
  extractFeatureFlags,
  safeParseBgConfig,
} from "@/lib/founderAnalytics";
import { evaluateRestaurantAccount } from "@/utils/accountGate";
import { extractPosTerminalCredentials, patchRestaurantBgConfig } from "@/utils/adminConfig";

export const runtime = "nodejs";

function hashAdminPin(salt: string, pin: string): string {
  return crypto.createHash("sha256").update(`${salt}:${pin}`).digest("hex");
}

function updatePatternToken(pattern: string, key: string, value: string): string {
  const parts = String(pattern || "")
    .split("|")
    .map((p) => p.trim())
    .filter(Boolean)
    .filter((p) => !p.startsWith(`${key}:`));
  if (value) parts.push(`${key}:${value}`);
  return parts.join("|");
}

export async function GET(req: NextRequest) {
  const ctx = await requireFounderContext();
  if ("errorResponse" in ctx) return ctx.errorResponse;
  const { admin } = ctx;

  try {
    const id = String(req.nextUrl.searchParams.get("id") || "").trim();
    if (!id) {
      return NextResponse.json({ ok: false, error: "Restaurant id is required." }, { status: 400 });
    }

    const { data: rest, error: restErr } = await admin
      .from("restaurants")
      .select("*")
      .eq("id", id)
      .maybeSingle();

    if (restErr) throw new Error(restErr.message);
    if (!rest) {
      return NextResponse.json({ ok: false, error: "Restaurant not found." }, { status: 404 });
    }

    const [
      locsRes,
      menuRes,
      ordersRes,
      invoicesRes,
      customersRes,
      invRes,
      auditRes,
      shiftsRes,
      scansRes,
      linksRes,
      founderAuditRes,
      usersResult,
    ] = await Promise.all([
      safeAdminSelect(
        admin.from("locations").select("*").eq("restaurant_id", id).order("name", { ascending: true })
      ),
      safeAdminSelect(
        admin
          .from("menu_items_v2")
          .select("*")
          .eq("restaurant_id", id)
          .order("category", { ascending: true })
      ),
      safeAdminSelect(
        admin
          .from("orders")
          .select("*")
          .eq("restaurant_id", id)
          .order("created_at", { ascending: false })
          .limit(1000)
      ),
      safeAdminSelect(
        admin
          .from("invoices")
          .select("*")
          .eq("restaurant_id", id)
          .order("created_at", { ascending: false })
          .limit(500)
      ),
      safeAdminSelect(
        admin
          .from("customers")
          .select("*")
          .eq("restaurant_id", id)
          .order("created_at", { ascending: false })
          .limit(500)
      ),
      safeAdminSelect(
        admin.from("inventory_items").select("*").eq("restaurant_id", id).order("name", { ascending: true })
      ),
      safeAdminSelect(
        admin
          .from("order_audit_logs")
          .select("*")
          .eq("restaurant_id", id)
          .order("created_at", { ascending: false })
          .limit(200)
      ),
      safeAdminSelect(
        admin
          .from("shift_closures")
          .select("*")
          .eq("restaurant_id", id)
          .order("created_at", { ascending: false })
          .limit(60)
      ),
      safeAdminSelect(
        admin
          .from("qr_scans")
          .select("*")
          .eq("restaurant_id", id)
          .order("scanned_at", { ascending: false })
          .limit(3000)
      ),
      safeAdminSelect(
        admin
          .from("payment_links")
          .select("*")
          .eq("restaurant_id", id)
          .order("created_at", { ascending: false })
          .limit(50)
      ),
      safeAdminSelect(
        admin
          .from("founder_audit_logs")
          .select("*")
          .eq("restaurant_id", id)
          .order("created_at", { ascending: false })
          .limit(40)
      ),
      admin.auth.admin.listUsers({ page: 1, perPage: 500 }),
    ]);

    const staffRows = invRes.rows.filter((i: any) => i.category === "STAFF_ROSTER");
    const inventoryItems = invRes.rows.filter((i: any) => i.category !== "STAFF_ROSTER");
    const nowMs = Date.now();

    const telemetry = computeRestaurantTelemetry({
      orders: ordersRes.rows,
      locations: locsRes.rows,
      menuItems: menuRes.rows,
      staffRows,
      qrScans: scansRes.rows,
      nowMs,
    });

    const analytics = buildRestaurantXrayAnalytics({
      orders: ordersRes.rows,
      locations: locsRes.rows,
      qrScans: scansRes.rows,
      days: 14,
      nowMs,
    });

    const linkedUsers = (usersResult?.data?.users || [])
      .filter((u: any) => {
        const primary = String(u?.user_metadata?.restaurant_id || "").trim();
        const ids = Array.isArray(u?.user_metadata?.restaurant_ids)
          ? u.user_metadata.restaurant_ids.map((x: unknown) => String(x || "").trim())
          : [];
        return primary === id || ids.includes(id);
      })
      .map((u: any) => ({
        id: u.id,
        email: u.email,
        lastSignInAt: u.last_sign_in_at,
        createdAt: u.created_at,
      }));

    return NextResponse.json({
      ok: true,
      restaurant: rest,
      gate: evaluateRestaurantAccount(rest),
      featureFlags: extractFeatureFlags(rest),
      bgConfig: safeParseBgConfig(rest.bg_image),
      posCredentials: extractPosTerminalCredentials(rest),
      telemetry,
      analytics,
      linkedUsers,
      locations: locsRes.rows,
      menuItems: menuRes.rows,
      orders: ordersRes.rows,
      invoices: invoicesRes.rows,
      customers: customersRes.rows,
      staffRows,
      inventoryItems,
      orderAuditLogs: auditRes.rows,
      shiftClosures: shiftsRes.rows,
      qrScans: scansRes.rows.slice(0, 150),
      paymentLinks: linksRes.rows,
      founderAuditLogs: founderAuditRes.rows,
      qrScansMissingTable: scansRes.missingTable,
    });
  } catch (err: any) {
    return NextResponse.json(
      { ok: false, error: err?.message || "Failed loading restaurant X-Ray." },
      { status: 500 }
    );
  }
}

export async function PATCH(req: NextRequest) {
  const ctx = await requireFounderContext();
  if ("errorResponse" in ctx) return ctx.errorResponse;
  const { founder, admin } = ctx;

  try {
    const body = await req.json().catch(() => ({}));

    // Handle Demo Lead status / notes update cleanly if specified
    if (body?.leadAction) {
      const leadId = String(body.leadAction.id || "").trim();
      const status = String(body.leadAction.status || "NEW").trim();
      const notes = body.leadAction.notes !== undefined ? String(body.leadAction.notes) : undefined;
      if (!leadId) {
        return NextResponse.json({ ok: false, error: "leadId is required." }, { status: 400 });
      }
      if (body.leadAction.delete === true) {
        const { error } = await admin.from("demo_requests").delete().eq("id", leadId);
        if (error) return NextResponse.json({ ok: false, error: error.message }, { status: 400 });
        await logFounderAudit(admin, founder.email || "founder", {
          action: "DELETE_LEAD",
          targetTable: "demo_requests",
          targetId: leadId,
          summary: `Deleted demo lead (${leadId})`,
        });
        return NextResponse.json({ ok: true, deletedLeadId: leadId });
      }
      const patch: Record<string, any> = { status };
      if (notes !== undefined) patch.notes = notes;
      const { error } = await admin.from("demo_requests").update(patch).eq("id", leadId);
      if (error) return NextResponse.json({ ok: false, error: error.message }, { status: 400 });
      return NextResponse.json({ ok: true });
    }

    const restaurantId = String(body?.id || body?.restaurantId || "").trim();
    if (!restaurantId) {
      return NextResponse.json({ ok: false, error: "Restaurant id is required." }, { status: 400 });
    }

    const { data: current, error: fetchErr } = await admin
      .from("restaurants")
      .select("*")
      .eq("id", restaurantId)
      .maybeSingle();

    if (fetchErr) throw new Error(fetchErr.message);
    if (!current) {
      return NextResponse.json({ ok: false, error: "Restaurant not found." }, { status: 404 });
    }

    // Handle Supabase Auth user actions (Reset Password / Generate Magic Sign-In Link)
    if (body?.authAction) {
      const act = String(body.authAction.type || "").trim();
      if (act === "set_password") {
        const userId = String(body.authAction.userId || "").trim();
        const newPassword = String(body.authAction.newPassword || "").trim();
        if (!userId || newPassword.length < 6) {
          return NextResponse.json(
            { ok: false, error: "Valid userId and password (min 6 chars) are required." },
            { status: 400 }
          );
        }
        const { error: pwErr } = await admin.auth.admin.updateUserById(userId, { password: newPassword });
        if (pwErr) return NextResponse.json({ ok: false, error: pwErr.message }, { status: 400 });
        await logFounderAudit(admin, founder.email || "founder", {
          restaurantId,
          action: "RESET_OWNER_PASSWORD",
          targetTable: "auth.users",
          targetId: userId,
          summary: `Reset login password for ${current.name} owner`,
        });
        return NextResponse.json({ ok: true, message: "Owner password updated." });
      }

      if (act === "magic_link") {
        const email = String(body.authAction.email || "").trim().toLowerCase();
        if (!email) {
          return NextResponse.json({ ok: false, error: "Owner email is required." }, { status: 400 });
        }
        const { data: linkData, error: linkErr } = await admin.auth.admin.generateLink({
          type: "magiclink",
          email,
        });
        if (linkErr) return NextResponse.json({ ok: false, error: linkErr.message }, { status: 400 });
        await logFounderAudit(admin, founder.email || "founder", {
          restaurantId,
          action: "GENERATE_MAGIC_LINK",
          targetTable: "auth.users",
          summary: `Generated owner sign-in link for ${email}`,
        });
        return NextResponse.json({
          ok: true,
          actionLink: linkData?.properties?.action_link || "",
        });
      }
    }

    const colUpdates: Record<string, any> = {};
    const simpleFields = [
      "name",
      "address",
      "business_type",
      "primary_color",
      "account_status",
      "subscription_plan",
      "blocked_reason",
      "trial_ends_at",
    ];
    for (const key of simpleFields) {
      if (body[key] !== undefined) {
        colUpdates[key] = body[key];
      }
    }

    if (body.slug !== undefined) {
      const cleanSlug = String(body.slug)
        .toLowerCase()
        .trim()
        .replace(/[^a-z0-9-]/g, "-")
        .replace(/^-+|-+$/g, "");
      if (!cleanSlug) {
        return NextResponse.json({ ok: false, error: "Invalid subdomain slug." }, { status: 400 });
      }
      colUpdates.slug = cleanSlug;
    }

    if (body.rawBgPattern !== undefined) {
      colUpdates.bg_pattern = String(body.rawBgPattern);
    }

    let bgPatch: Record<string, any> = {};
    if (body.bgConfigPatch && typeof body.bgConfigPatch === "object") {
      bgPatch = { ...bgPatch, ...body.bgConfigPatch };
    }
    if (body.featureFlags && typeof body.featureFlags === "object") {
      bgPatch.featureFlags = {
        ...extractFeatureFlags(current),
        ...body.featureFlags,
      };
    }

    if (
      body.account_status !== undefined ||
      body.subscription_plan !== undefined ||
      body.trial_ends_at !== undefined ||
      body.blocked_reason !== undefined
    ) {
      const currentBg = safeParseBgConfig(current.bg_image);
      const nextStatus = body.account_status ?? current.account_status ?? currentBg?.saasAccount?.status ?? "TRIAL";
      const nextPlan = body.subscription_plan ?? current.subscription_plan ?? currentBg?.saasAccount?.plan ?? "14-Day Free Trial";
      const nextTrial = body.trial_ends_at !== undefined ? body.trial_ends_at : current.trial_ends_at;
      const nextReason =
        nextStatus === "BLOCKED"
          ? body.blocked_reason ?? current.blocked_reason ?? "Paused by administration"
          : "";
      colUpdates.blocked_reason = nextReason || null;
      bgPatch.saasAccount = {
        ...(currentBg.saasAccount || {}),
        status: nextStatus,
        plan: nextPlan,
        trialEndsAt: nextTrial,
        reason: nextReason,
      };
    }

    // Reset Owner Admin PIN / POS Terminal UID+PIN
    if (body.resetPins) {
      const { adminPin, posUid, posPin } = body.resetPins;
      if (adminPin && /^\d{4}$/.test(String(adminPin).trim())) {
        const salt = crypto.randomBytes(16).toString("hex");
        const hash = hashAdminPin(salt, String(adminPin).trim());
        bgPatch.roleAccess = {
          ownerLockPinHash: hash,
          ownerLockPinSalt: salt,
          ownerLockPinConfigured: true,
          updatedAt: new Date().toISOString(),
        };
      }
      const nextUid = String(posUid || "").trim().toUpperCase();
      const nextPosPin = String(posPin || "").trim();
      if (nextUid || (nextPosPin && /^\d{4}$/.test(nextPosPin))) {
        const existingCreds = extractPosTerminalCredentials(current);
        const finalUid = nextUid || existingCreds.uid;
        const finalPin = nextPosPin || existingCreds.pin;
        let nextPattern = String(colUpdates.bg_pattern ?? current.bg_pattern ?? "");
        nextPattern = updatePatternToken(nextPattern, "POS_UID", finalUid);
        nextPattern = updatePatternToken(nextPattern, "POS_PIN", finalPin);
        colUpdates.bg_pattern = nextPattern;
        bgPatch.posTerminalAccess = {
          uid: finalUid,
          pin: finalPin,
          updatedAt: new Date().toISOString(),
        };
      }
    }

    if (body.rawBgImageJson !== undefined) {
      const parsedRaw =
        typeof body.rawBgImageJson === "string"
          ? JSON.parse(body.rawBgImageJson)
          : body.rawBgImageJson;
      colUpdates.bg_image = JSON.stringify(parsedRaw);
    }

    if (Object.keys(colUpdates).length > 0) {
      const { error: upErr } = await admin.from("restaurants").update(colUpdates).eq("id", restaurantId);
      if (upErr) return NextResponse.json({ ok: false, error: upErr.message }, { status: 400 });
    }

    if (Object.keys(bgPatch).length > 0 && body.rawBgImageJson === undefined) {
      const { error: bgErr } = await patchRestaurantBgConfig(admin, restaurantId, bgPatch);
      if (bgErr) return NextResponse.json({ ok: false, error: bgErr.message }, { status: 400 });
    }

    const { data: updated } = await admin.from("restaurants").select("*").eq("id", restaurantId).single();

    await logFounderAudit(admin, founder.email || "founder", {
      restaurantId,
      action: "UPDATE_RESTAURANT",
      targetTable: "restaurants",
      targetId: restaurantId,
      summary: `Updated ${updated?.name || current.name} (${Object.keys({ ...colUpdates, ...bgPatch }).join(", ")})`,
    });

    return NextResponse.json({
      ok: true,
      restaurant: updated,
      gate: evaluateRestaurantAccount(updated),
      featureFlags: extractFeatureFlags(updated),
    });
  } catch (err: any) {
    return NextResponse.json(
      { ok: false, error: err?.message || "Failed updating restaurant." },
      { status: 500 }
    );
  }
}

export async function DELETE(req: NextRequest) {
  const ctx = await requireFounderContext();
  if ("errorResponse" in ctx) return ctx.errorResponse;
  const { founder, admin } = ctx;

  try {
    const id = String(req.nextUrl.searchParams.get("id") || "").trim();
    const confirmSlug = String(req.nextUrl.searchParams.get("confirmSlug") || "").trim().toLowerCase();

    if (!id) {
      return NextResponse.json({ ok: false, error: "Restaurant id is required." }, { status: 400 });
    }

    const { data: rest } = await admin
      .from("restaurants")
      .select("id, name, slug")
      .eq("id", id)
      .maybeSingle();

    if (!rest) {
      return NextResponse.json({ ok: false, error: "Restaurant not found." }, { status: 404 });
    }

    if (!confirmSlug || confirmSlug !== String(rest.slug || "").toLowerCase()) {
      return NextResponse.json(
        { ok: false, error: `Confirmation failed. Type exact slug "${rest.slug}" to delete.` },
        { status: 400 }
      );
    }

    await logFounderAudit(admin, founder.email || "founder", {
      action: "DELETE_RESTAURANT",
      targetTable: "restaurants",
      targetId: rest.id,
      summary: `Deleted restaurant ${rest.name} (${rest.slug})`,
    });

    const { error } = await admin.from("restaurants").delete().eq("id", rest.id);
    if (error) {
      return NextResponse.json({ ok: false, error: error.message }, { status: 400 });
    }

    return NextResponse.json({ ok: true, deletedId: rest.id });
  } catch (err: any) {
    return NextResponse.json(
      { ok: false, error: err?.message || "Failed deleting restaurant." },
      { status: 500 }
    );
  }
}
