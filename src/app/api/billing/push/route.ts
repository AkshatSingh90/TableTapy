import crypto from "node:crypto";
import { NextRequest, NextResponse } from "next/server";
import { requireFounderAuth } from "@/lib/billingAuth";
import { getSupabaseAdmin } from "@/lib/supabaseAdmin";
import { resolveBillingPlan } from "@/lib/billingPlans";
import {
  BILLING_LATE_WINDOW_MINUTES,
  createOrReusePendingOrderForLink,
  setRestaurantLiveBillingPopup,
  supersedeOpenBillingForRestaurant,
} from "@/lib/famappGateway";
import {
  BillingPopupTarget,
  buildLiveBillingPopupObject,
} from "@/lib/liveBillingPopup";

export const runtime = "nodejs";

function normalizeTarget(raw: unknown): BillingPopupTarget {
  const s = String(raw || "ADMIN").trim().toUpperCase();
  if (s === "POS" || s === "BOTH") return s;
  return "ADMIN";
}

export async function POST(req: NextRequest) {
  const founder = await requireFounderAuth();
  if (!founder) {
    return NextResponse.json({ ok: false, error: "Founder authentication required." }, { status: 401 });
  }

  try {
    const body = await req.json().catch(() => ({}));
    const restaurantId = String(body?.restaurantId || "").trim();
    const action = String(body?.action || "PUSH").trim().toUpperCase();

    if (!restaurantId) {
      return NextResponse.json({ ok: false, error: "restaurantId is required." }, { status: 400 });
    }

    const admin = getSupabaseAdmin();

    if (action === "HIDE") {
      await setRestaurantLiveBillingPopup(admin, restaurantId, null);
      return NextResponse.json({ ok: true, hidden: true });
    }

    const planId = String(body?.planId || "test_1").trim();
    const target = normalizeTarget(body?.target);
    const customAmount = body?.amount !== undefined ? Number(body.amount) : undefined;
    const customLabel = body?.planLabel ? String(body.planLabel) : undefined;
    const customDays = body?.durationDays !== undefined ? Number(body.durationDays) : undefined;

    const { data: rest, error: restErr } = await admin
      .from("restaurants")
      .select("id, name, slug")
      .eq("id", restaurantId)
      .maybeSingle();

    if (restErr) throw new Error(restErr.message);
    if (!rest) {
      return NextResponse.json({ ok: false, error: "Restaurant not found." }, { status: 404 });
    }

    await supersedeOpenBillingForRestaurant(admin, rest.id);

    const plan = resolveBillingPlan(planId, customAmount, customLabel, customDays);
    const token = crypto.randomBytes(12).toString("base64url");

    const { data: createdLink, error: linkErr } = await admin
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

    if (linkErr) throw new Error(linkErr.message);

    const { order, upiLink, upiId } = await createOrReusePendingOrderForLink(admin, createdLink, {
      forceNew: true,
    });

    const popup = buildLiveBillingPopupObject({
      link: createdLink,
      order,
      upiId,
      upiLink,
      target,
      lateWindowMinutes: BILLING_LATE_WINDOW_MINUTES,
    });

    await setRestaurantLiveBillingPopup(admin, rest.id, popup);

    return NextResponse.json({
      ok: true,
      popup,
      link: createdLink,
      order,
      restaurant: rest,
      payPath: `/pay/${createdLink.token}`,
    });
  } catch (err: any) {
    return NextResponse.json(
      { ok: false, error: err?.message || "Failed to push live payment QR." },
      { status: 500 }
    );
  }
}
