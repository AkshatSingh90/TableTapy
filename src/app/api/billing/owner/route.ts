import crypto from "node:crypto";
import { NextRequest, NextResponse } from "next/server";
import { requireOwnerOrFounderForRestaurant } from "@/lib/billingAuth";
import { getSupabaseAdmin } from "@/lib/supabaseAdmin";
import { resolveBillingPlan } from "@/lib/billingPlans";

export const runtime = "nodejs";

export async function GET(req: NextRequest) {
  try {
    const restaurantId = String(req.nextUrl.searchParams.get("restaurantId") || "").trim();
    if (!restaurantId) {
      return NextResponse.json({ ok: false, error: "restaurantId is required." }, { status: 400 });
    }

    const auth = await requireOwnerOrFounderForRestaurant(restaurantId);
    if (!auth) {
      return NextResponse.json({ ok: false, error: "Unauthorized." }, { status: 401 });
    }

    const admin = getSupabaseAdmin();
    const { data: links } = await admin
      .from("payment_links")
      .select("id, token, plan_id, plan_label, duration_days, amount, status, paid_order_id, created_at, paid_at")
      .eq("restaurant_id", restaurantId)
      .order("created_at", { ascending: false })
      .limit(10);

    const openLink = (links || []).find((l: any) => l.status === "OPEN") || null;
    const latestPaidLink = (links || []).find((l: any) => l.status === "PAID") || null;

    let latestPaidTx: any = null;
    if (latestPaidLink?.paid_order_id) {
      const { data: orderRow } = await admin
        .from("payment_orders")
        .select("order_id, amount, paid_at, transaction_id")
        .eq("order_id", latestPaidLink.paid_order_id)
        .maybeSingle();

      if (orderRow?.transaction_id) {
        const { data: txRow } = await admin
          .from("payment_transactions")
          .select("utr, fam_tx_id, sender, received_at")
          .eq("tx_id", orderRow.transaction_id)
          .maybeSingle();
        latestPaidTx = { ...orderRow, ...(txRow || {}) };
      } else {
        latestPaidTx = orderRow;
      }
    }

    return NextResponse.json({
      ok: true,
      openLink,
      latestPaidLink,
      latestPaidTx,
      recentLinks: links || [],
    });
  } catch (err: any) {
    return NextResponse.json(
      { ok: false, error: err?.message || "Could not load subscription billing details." },
      { status: 500 }
    );
  }
}

export async function POST(req: NextRequest) {
  try {
    const body = await req.json().catch(() => ({}));
    const restaurantId = String(body?.restaurantId || "").trim();
    const planId = String(body?.planId || "test_1").trim();

    if (!restaurantId) {
      return NextResponse.json({ ok: false, error: "restaurantId is required." }, { status: 400 });
    }

    const auth = await requireOwnerOrFounderForRestaurant(restaurantId);
    if (!auth) {
      return NextResponse.json({ ok: false, error: "Unauthorized." }, { status: 401 });
    }

    // Owners can generate preset plans (including ₹1 test link) cleanly without arbitrary custom overrides
    const allowedOwnerPlans = new Set([
      "test_1",
      "starter_monthly",
      "starter_annual",
      "pro_monthly",
      "pro_annual",
    ]);
    const safePlanId = allowedOwnerPlans.has(planId) ? planId : "test_1";
    const plan = resolveBillingPlan(safePlanId);
    const admin = getSupabaseAdmin();

    // Reuse an existing OPEN link for the same plan so repeated clicks don't spam duplicate links
    const { data: existingOpen } = await admin
      .from("payment_links")
      .select("*")
      .eq("restaurant_id", restaurantId)
      .eq("plan_id", plan.id)
      .eq("status", "OPEN")
      .order("created_at", { ascending: false })
      .limit(1);

    if (existingOpen && existingOpen.length > 0) {
      return NextResponse.json({
        ok: true,
        link: existingOpen[0],
        payPath: `/pay/${existingOpen[0].token}`,
      });
    }

    const token = crypto.randomBytes(12).toString("base64url");
    const { data: created, error: insertErr } = await admin
      .from("payment_links")
      .insert({
        token,
        restaurant_id: restaurantId,
        plan_id: plan.id,
        plan_label: plan.label,
        duration_days: plan.durationDays,
        amount: plan.amount,
        status: "OPEN",
        created_by: auth.user.email || "owner",
      })
      .select("*")
      .single();

    if (insertErr) throw insertErr;

    return NextResponse.json({
      ok: true,
      link: created,
      payPath: `/pay/${created.token}`,
    });
  } catch (err: any) {
    return NextResponse.json(
      { ok: false, error: err?.message || "Failed to initialize payment link." },
      { status: 500 }
    );
  }
}
