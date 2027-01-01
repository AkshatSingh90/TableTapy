import crypto from "node:crypto";
import { NextRequest, NextResponse } from "next/server";
import { requireFounderContext, safeAdminSelect, logFounderAudit } from "@/lib/founderServer";
import {
  buildDailyTrendSeries,
  computeRestaurantTelemetry,
  extractFeatureFlags,
} from "@/lib/founderAnalytics";
import { buildNewTrialSaasMetadata, evaluateRestaurantAccount } from "@/utils/accountGate";
import {
  generateRandomFourDigitPin,
  generateRestaurantPosUid,
} from "@/utils/adminConfig";

export const runtime = "nodejs";

export async function GET() {
  const ctx = await requireFounderContext();
  if ("errorResponse" in ctx) return ctx.errorResponse;
  const { admin } = ctx;

  try {
    const [
      restRes,
      leadsRes,
      locsRes,
      menuRes,
      staffRes,
      ordersRes,
      scansRes,
      auditRes,
      linksRes,
      invoicesCountRes,
      customersCountRes,
      usersResult,
    ] = await Promise.all([
      safeAdminSelect(admin.from("restaurants").select("*").order("created_at", { ascending: false })),
      safeAdminSelect(admin.from("demo_requests").select("*").order("created_at", { ascending: false })),
      safeAdminSelect(admin.from("locations").select("id, restaurant_id, name, type, secure_code")),
      safeAdminSelect(admin.from("menu_items_v2").select("id, restaurant_id")),
      safeAdminSelect(
        admin
          .from("inventory_items")
          .select("id, restaurant_id, name")
          .eq("category", "STAFF_ROSTER")
      ),
      safeAdminSelect(
        admin
          .from("orders")
          .select("id, restaurant_id, total, status, table_no, payment_method, items_json, created_at, note")
          .order("created_at", { ascending: false })
          .limit(5000)
      ),
      safeAdminSelect(
        admin
          .from("qr_scans")
          .select("id, restaurant_id, location_id, table_name, device_type, scanned_at")
          .order("scanned_at", { ascending: false })
          .limit(6000)
      ),
      safeAdminSelect(
        admin
          .from("founder_audit_logs")
          .select("*")
          .order("created_at", { ascending: false })
          .limit(40)
      ),
      safeAdminSelect(
        admin
          .from("payment_links")
          .select("*")
          .order("created_at", { ascending: false })
          .limit(100)
      ),
      admin.from("invoices").select("id", { count: "exact", head: true }),
      admin.from("customers").select("id", { count: "exact", head: true }),
      admin.auth.admin.listUsers({ page: 1, perPage: 500 }),
    ]);

    if (restRes.error) {
      return NextResponse.json({ ok: false, error: restRes.error }, { status: 500 });
    }

    const authUsers = usersResult?.data?.users || [];
    const usersByRest = new Map<string, any[]>();
    for (const u of authUsers) {
      const ids = new Set<string>();
      const primaryId = String(u?.user_metadata?.restaurant_id || "").trim();
      if (primaryId) ids.add(primaryId);
      const list = u?.user_metadata?.restaurant_ids;
      if (Array.isArray(list)) {
        list.forEach((item: unknown) => {
          const s = String(item || "").trim();
          if (s) ids.add(s);
        });
      }
      ids.forEach((rid) => {
        const arr = usersByRest.get(rid) || [];
        arr.push({
          id: u.id,
          email: u.email,
          lastSignInAt: u.last_sign_in_at,
          createdAt: u.created_at,
        });
        usersByRest.set(rid, arr);
      });
    }

    const groupByRest = (rows: any[]) => {
      const map = new Map<string, any[]>();
      for (const r of rows) {
        const rid = String(r?.restaurant_id || "");
        if (!rid) continue;
        const arr = map.get(rid) || [];
        arr.push(r);
        map.set(rid, arr);
      }
      return map;
    };

    const ordersByRest = groupByRest(ordersRes.rows);
    const locsByRest = groupByRest(locsRes.rows);
    const menuByRest = groupByRest(menuRes.rows);
    const staffByRest = groupByRest(staffRes.rows);
    const scansByRest = groupByRest(scansRes.rows);
    const nowMs = Date.now();

    const restaurants = restRes.rows.map((rest: any) => {
      const telemetry = computeRestaurantTelemetry({
        orders: ordersByRest.get(rest.id) || [],
        locations: locsByRest.get(rest.id) || [],
        menuItems: menuByRest.get(rest.id) || [],
        staffRows: staffByRest.get(rest.id) || [],
        qrScans: scansByRest.get(rest.id) || [],
        nowMs,
      });
      const gate = evaluateRestaurantAccount(rest);
      return {
        ...rest,
        gate,
        featureFlags: extractFeatureFlags(rest),
        telemetry,
        owners: usersByRest.get(rest.id) || [],
      };
    });

    const dailySeries = buildDailyTrendSeries({
      orders: ordersRes.rows,
      scans: scansRes.rows,
      restaurants: restRes.rows,
      days: 14,
      nowMs,
    });

    let paidMrr = 0;
    let expiring7d = 0;
    const sevenDaysMs = nowMs + 7 * 86400000;

    for (const r of restaurants) {
      if (r.gate.status === "ACTIVE") {
        const p = String(r.gate.plan || "").toLowerCase();
        paidMrr += p.includes("699") || p.includes("base") ? 699 : p.includes("1999") ? 1999 : 999;
      }
      if (r.gate.trialEndsAt) {
        const endMs = new Date(r.gate.trialEndsAt).getTime();
        if (Number.isFinite(endMs) && endMs >= nowMs && endMs <= sevenDaysMs) {
          expiring7d++;
        }
      }
    }

    const totalRevenue = restaurants.reduce((s, r) => s + r.telemetry.revenueTotal, 0);
    const ordersToday = restaurants.reduce((s, r) => s + r.telemetry.ordersToday, 0);
    const scansToday = restaurants.reduce((s, r) => s + r.telemetry.scansToday, 0);
    const scansTotal = restaurants.reduce((s, r) => s + r.telemetry.scansTotal, 0);

    return NextResponse.json({
      ok: true,
      restaurants,
      demoLeads: leadsRes.rows,
      leadsError: leadsRes.error,
      auditLogs: auditRes.rows,
      paymentLinks: linksRes.rows,
      dailySeries,
      platformStats: {
        totalRestaurants: restaurants.length,
        activeCount: restaurants.filter((r) => r.gate.status === "ACTIVE").length,
        trialCount: restaurants.filter((r) => r.gate.status === "TRIAL").length,
        lockedCount: restaurants.filter((r) => r.gate.isLocked).length,
        expiring7d,
        paidMrr,
        totalRevenue: Math.round(totalRevenue * 100) / 100,
        ordersToday,
        ordersLoaded: ordersRes.rows.length,
        scansToday,
        scansTotal,
        invoicesCount: invoicesCountRes.count ?? 0,
        customersCount: customersCountRes.count ?? 0,
        dishesCount: menuRes.rows.length,
        tablesCount: locsRes.rows.length,
      },
      needsSqlMigration: scansRes.missingTable || auditRes.missingTable,
      migrationTablesMissing: {
        qr_scans: scansRes.missingTable,
        founder_audit_logs: auditRes.missingTable,
      },
    });
  } catch (err: any) {
    return NextResponse.json(
      { ok: false, error: err?.message || "Failed to load founder overview." },
      { status: 500 }
    );
  }
}

export async function POST(req: NextRequest) {
  const ctx = await requireFounderContext();
  if ("errorResponse" in ctx) return ctx.errorResponse;
  const { founder, admin } = ctx;

  try {
    const body = await req.json().catch(() => ({}));
    const name = String(body?.name || "").trim();
    const rawSlug = String(body?.slug || name)
      .toLowerCase()
      .trim()
      .replace(/[^a-z0-9-]/g, "-")
      .replace(/^-+|-+$/g, "");
    const businessType =
      String(body?.businessType || "RESTAURANT").toUpperCase() === "HOTEL" ? "HOTEL" : "RESTAURANT";
    const ownerEmail = String(body?.ownerEmail || "").trim().toLowerCase();
    const ownerPassword = String(body?.ownerPassword || "").trim();
    const trialDays = Math.max(0, Math.min(3650, Number(body?.trialDays ?? 14) || 14));
    const seedTables = Math.max(0, Math.min(20, Number(body?.seedTables ?? 4) || 0));
    const planLabel = String(body?.planLabel || `${trialDays}-Day Free Trial`).trim();
    const accountStatus = String(body?.accountStatus || "TRIAL").toUpperCase() === "ACTIVE" ? "ACTIVE" : "TRIAL";

    if (!name || !rawSlug) {
      return NextResponse.json({ ok: false, error: "Restaurant name and slug are required." }, { status: 400 });
    }

    const posUid = generateRestaurantPosUid(name);
    const posPin = generateRandomFourDigitPin();
    const trialMeta = buildNewTrialSaasMetadata(trialDays);
    const bgPattern = `POS_UID:${posUid}|POS_PIN:${posPin}`;
    const bgImage = JSON.stringify({
      saasAccount: {
        status: accountStatus,
        plan: planLabel,
        trialEndsAt: trialMeta.trialEndsAt,
        reason: "",
      },
      posTerminalAccess: { uid: posUid, pin: posPin, updatedAt: new Date().toISOString() },
    });

    const { data: createdRest, error: restErr } = await admin
      .from("restaurants")
      .insert({
        name,
        slug: rawSlug,
        address: String(body?.address || "").trim(),
        business_type: businessType,
        account_status: accountStatus,
        trial_ends_at: trialMeta.trialEndsAt,
        subscription_plan: planLabel,
        bg_pattern: bgPattern,
        bg_image: bgImage,
      })
      .select("*")
      .single();

    if (restErr || !createdRest) {
      return NextResponse.json(
        { ok: false, error: restErr?.message || "Could not create restaurant." },
        { status: 400 }
      );
    }

    let ownerAuthNote = "No owner login created (you can open directly as Founder).";
    if (ownerEmail) {
      const passwordToUse =
        ownerPassword.length >= 6 ? ownerPassword : `Tt@${crypto.randomBytes(4).toString("hex")}`;
      const { data: createdUser, error: authErr } = await admin.auth.admin.createUser({
        email: ownerEmail,
        password: passwordToUse,
        email_confirm: true,
        user_metadata: {
          restaurant_id: createdRest.id,
          restaurant_ids: [createdRest.id],
          slug: createdRest.slug,
        },
      });
      if (authErr) {
        // Attach to existing user if already registered
        const { data: usersList } = await admin.auth.admin.listUsers({ page: 1, perPage: 500 });
        const existing = usersList?.users?.find(
          (u) => String(u.email || "").toLowerCase() === ownerEmail
        );
        if (existing) {
          const prevIds = Array.isArray(existing.user_metadata?.restaurant_ids)
            ? existing.user_metadata.restaurant_ids
            : [];
          const nextIds = Array.from(new Set([...prevIds, createdRest.id]));
          await admin.auth.admin.updateUserById(existing.id, {
            user_metadata: {
              ...(existing.user_metadata || {}),
              restaurant_id: createdRest.id,
              restaurant_ids: nextIds,
              slug: createdRest.slug,
            },
          });
          ownerAuthNote = `Attached to existing owner account (${ownerEmail}).`;
        } else {
          ownerAuthNote = `Store created, owner account notice: ${authErr.message}`;
        }
      } else if (createdUser?.user) {
        ownerAuthNote = `Created owner account ${ownerEmail} (password: ${passwordToUse}).`;
      }
    }

    if (seedTables > 0) {
      const tablePayloads = Array.from({ length: seedTables }, (_, i) => ({
        restaurant_id: createdRest.id,
        type: businessType === "HOTEL" ? "ROOM" : "TABLE",
        name: businessType === "HOTEL" ? `Room ${101 + i}` : `Table ${i + 1}`,
        secure_code: crypto.randomBytes(4).toString("hex"),
      }));
      await admin.from("locations").insert(tablePayloads);
    }

    await logFounderAudit(admin, founder.email || "founder", {
      restaurantId: createdRest.id,
      action: "CREATE_RESTAURANT",
      targetTable: "restaurants",
      targetId: createdRest.id,
      summary: `Created restaurant ${createdRest.name} (${createdRest.slug}.tabletapy.online)`,
      details: { posUid, seedTables, ownerEmail: ownerEmail || null },
    });

    return NextResponse.json({
      ok: true,
      restaurant: createdRest,
      posUid,
      posPin,
      ownerAuthNote,
    });
  } catch (err: any) {
    return NextResponse.json(
      { ok: false, error: err?.message || "Failed creating restaurant." },
      { status: 500 }
    );
  }
}
