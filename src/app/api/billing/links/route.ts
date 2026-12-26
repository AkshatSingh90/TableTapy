import crypto from "node:crypto";
import { NextRequest, NextResponse } from "next/server";
import { requireFounderAuth } from "@/lib/billingAuth";
import { getSupabaseAdmin } from "@/lib/supabaseAdmin";
import { resolveBillingPlan } from "@/lib/billingPlans";
import { expireOverduePaymentOrders, pollGmailOnce, supersedeOpenBillingForRestaurant } from "@/lib/famappGateway";

export const runtime = "nodejs";

export async function GET(req: NextRequest) {
  const founder = await requireFounderAuth();
  if (!founder) {
    return NextResponse.json({ ok: false, error: "Founder authentication required." }, { status: 401 });
  }

  try {
    const admin = getSupabaseAdmin();
    const shouldSync = req.nextUrl.searchParams.get("sync") === "1";
    let syncResult = null;
    if (shouldSync) {
      syncResult = await pollGmailOnce({ manual: true });
    } else {
      await expireOverduePaymentOrders(admin);
    }

    const [
      { data: links, error: linksErr },
      { data: orders, error: ordersErr },
      { data: transactions, error: txErr },
      { data: stateRow, error: stateErr },
    ] = await Promise.all([
      admin
        .from("payment_links")
        .select("*, restaurants(name, slug)")
        .order("created_at", { ascending: false })
        .limit(50),
      admin
        .from("payment_orders")
        .select("*")
        .order("created_at", { ascending: false })
        .limit(50),
      admin
        .from("payment_transactions")
        .select("*")
        .order("received_at", { ascending: false })
        .limit(30),
      admin.from("gateway_state").select("*").eq("id", 1).maybeSingle(),
    ]);

    const firstErr = linksErr || ordersErr || txErr || stateErr;
    if (firstErr) {
      throw new Error(firstErr.message);
    }

    return NextResponse.json({
      ok: true,
      syncResult,
      links: links || [],
      orders: orders || [],
      transactions: transactions || [],
      gatewayState: stateRow || null,
    });
  } catch (err: any) {
    return NextResponse.json(
      { ok: false, error: err?.message || "Failed to load billing ledger." },
      { status: 500 }
    );
  }
}

export async function POST(req: NextRequest) {
  const founder = await requireFounderAuth();
  if (!founder) {
    return NextResponse.json({ ok: false, error: "Founder authentication required." }, { status: 401 });
  }

  try {
    const body = await req.json().catch(() => ({}));
    const restaurantId = String(body?.restaurantId || "").trim();
    const planId = String(body?.planId || "test_1").trim();
    const customAmount = body?.amount !== undefined ? Number(body.amount) : undefined;
    const customLabel = body?.planLabel ? String(body.planLabel) : undefined;
    const customDays = body?.durationDays !== undefined ? Number(body.durationDays) : undefined;

    if (!restaurantId) {
      return NextResponse.json({ ok: false, error: "restaurantId is required." }, { status: 400 });
    }

    const admin = getSupabaseAdmin();
    const { data: rest, error: restErr } = await admin
      .from("restaurants")
      .select("id, name, slug")
      .eq("id", restaurantId)
      .maybeSingle();

    if (restErr) {
      throw new Error(restErr.message);
    }

    if (!rest) {
      return NextResponse.json({ ok: false, error: `Restaurant not found (${restaurantId}).` }, { status: 404 });
    }

    await supersedeOpenBillingForRestaurant(admin, rest.id);

    const plan = resolveBillingPlan(planId, customAmount, customLabel, customDays);
    const token = crypto.randomBytes(12).toString("base64url");

    const { data: created, error: insertErr } = await admin
      .from("payment_links")
      .insert({
        token,
        restaurant_id: rest.id,
        plan_id: plan.id,
        plan_label: plan.label,
        duration_days: plan.durationDays,
        amount: plan.amount,
        status: "OPEN",
        created_by: founder.email || "founder",
      })
      .select("*")
      .single();

    if (insertErr) {
      throw insertErr;
    }

    return NextResponse.json({
      ok: true,
      link: created,
      restaurant: rest,
      payPath: `/pay/${created.token}`,
    });
  } catch (err: any) {
    return NextResponse.json(
      { ok: false, error: err?.message || "Could not create payment link." },
      { status: 500 }
    );
  }
}
