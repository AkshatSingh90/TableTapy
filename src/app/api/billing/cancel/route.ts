import { NextRequest, NextResponse } from "next/server";
import { requireFounderAuth } from "@/lib/billingAuth";
import { getSupabaseAdmin } from "@/lib/supabaseAdmin";
import { setRestaurantLiveBillingPopup } from "@/lib/famappGateway";

export const runtime = "nodejs";

export async function POST(req: NextRequest) {
  const founder = await requireFounderAuth();
  if (!founder) {
    return NextResponse.json({ ok: false, error: "Founder authentication required." }, { status: 401 });
  }

  try {
    const body = await req.json().catch(() => ({}));
    const linkId = String(body?.linkId || "").trim();
    const orderId = String(body?.orderId || "").trim();

    if (!linkId && !orderId) {
      return NextResponse.json({ ok: false, error: "Provide linkId or orderId." }, { status: 400 });
    }

    const admin = getSupabaseAdmin();

    if (linkId) {
      const { data: link, error: linkErr } = await admin
        .from("payment_links")
        .select("*")
        .eq("id", linkId)
        .maybeSingle();

      if (linkErr) throw new Error(linkErr.message);
      if (!link) {
        return NextResponse.json({ ok: false, error: "Payment link not found." }, { status: 404 });
      }
      if (link.status === "PAID") {
        return NextResponse.json({ ok: false, error: "Paid links cannot be cancelled." }, { status: 400 });
      }

      await admin.from("payment_links").update({ status: "CANCELLED" }).eq("id", linkId);
      await admin
        .from("payment_orders")
        .update({ status: "CANCELLED" })
        .eq("payment_link_id", linkId)
        .eq("status", "PENDING");

      if (link.restaurant_id) {
        await setRestaurantLiveBillingPopup(admin, link.restaurant_id, null).catch(() => {});
      }

      return NextResponse.json({ ok: true, linkId, status: "CANCELLED" });
    }

    const { data: order, error: orderErr } = await admin
      .from("payment_orders")
      .select("*")
      .eq("order_id", orderId)
      .maybeSingle();

    if (orderErr) throw new Error(orderErr.message);
    if (!order) {
      return NextResponse.json({ ok: false, error: "Payment order not found." }, { status: 404 });
    }
    if (order.status === "PAID") {
      return NextResponse.json({ ok: false, error: "Order is already paid." }, { status: 400 });
    }

    await admin.from("payment_orders").update({ status: "CANCELLED" }).eq("order_id", orderId);
    if (order.restaurant_id) {
      await setRestaurantLiveBillingPopup(admin, order.restaurant_id, null).catch(() => {});
    }
    return NextResponse.json({ ok: true, orderId, status: "CANCELLED" });
  } catch (err: any) {
    return NextResponse.json(
      { ok: false, error: err?.message || "Failed to cancel payment session." },
      { status: 500 }
    );
  }
}
