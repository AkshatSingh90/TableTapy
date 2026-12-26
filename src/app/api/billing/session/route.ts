import { NextRequest, NextResponse } from "next/server";
import { getSupabaseAdmin } from "@/lib/supabaseAdmin";
import { createOrReusePendingOrderForLink } from "@/lib/famappGateway";
import { billingOptionsResponse, withBillingCors } from "@/lib/billingCors";

export const runtime = "nodejs";

export function OPTIONS(req: NextRequest) {
  return billingOptionsResponse(req);
}

export async function POST(req: NextRequest) {
  try {
    const body = await req.json().catch(() => ({}));
    const token = String(body?.token || "").trim();
    const forceNew = Boolean(body?.forceNew);

    if (!token) {
      return withBillingCors(
        NextResponse.json({ ok: false, error: "Missing payment token." }, { status: 400 }),
        req
      );
    }

    const admin = getSupabaseAdmin();

    const { data: link, error: linkErr } = await admin
      .from("payment_links")
      .select("*, restaurants(id, name, slug, account_status, subscription_plan)")
      .eq("token", token)
      .maybeSingle();

    if (linkErr) {
      throw new Error(linkErr.message);
    }

    if (!link) {
      return withBillingCors(
        NextResponse.json({ ok: false, error: "Invalid or unknown payment link." }, { status: 404 }),
        req
      );
    }

    const restaurant = link.restaurants || null;

    if (link.status === "CANCELLED") {
      return withBillingCors(
        NextResponse.json({
          ok: true,
          linkStatus: "CANCELLED",
          link,
          restaurant,
        }),
        req
      );
    }

    if (link.status === "PAID") {
      const { data: paidOrder } = link.paid_order_id
        ? await admin.from("payment_orders").select("*").eq("order_id", link.paid_order_id).maybeSingle()
        : { data: null };

      let txRow = null;
      if (paidOrder?.transaction_id) {
        const { data: t } = await admin
          .from("payment_transactions")
          .select("tx_id, utr, fam_tx_id, sender, received_at")
          .eq("tx_id", paidOrder.transaction_id)
          .maybeSingle();
        txRow = t;
      }

      return withBillingCors(
        NextResponse.json({
          ok: true,
          linkStatus: "PAID",
          link,
          restaurant,
          order: paidOrder,
          transaction: txRow,
        }),
        req
      );
    }

    const { order, upiLink, gpayLink, upiId } = await createOrReusePendingOrderForLink(admin, link, {
      forceNew,
    });

    return withBillingCors(
      NextResponse.json({
        ok: true,
        linkStatus: "OPEN",
        link,
        restaurant,
        order,
        upiLink,
        gpayLink,
        upiId,
      }),
      req
    );
  } catch (err: any) {
    return withBillingCors(
      NextResponse.json(
        { ok: false, error: err?.message || "Could not initialize payment session." },
        { status: 500 }
      ),
      req
    );
  }
}
