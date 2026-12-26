import { NextRequest, NextResponse } from "next/server";
import { getSupabaseAdmin } from "@/lib/supabaseAdmin";
import { expireOverduePaymentOrders, pollGmailOnce } from "@/lib/famappGateway";
import { billingOptionsResponse, withBillingCors } from "@/lib/billingCors";

export const runtime = "nodejs";

export function OPTIONS(req: NextRequest) {
  return billingOptionsResponse(req);
}

export async function GET(req: NextRequest) {
  try {
    const orderId = String(req.nextUrl.searchParams.get("orderId") || "").trim();
    const token = String(req.nextUrl.searchParams.get("token") || "").trim();
    const manual = req.nextUrl.searchParams.get("manual") === "1";

    if (!orderId && !token) {
      return withBillingCors(
        NextResponse.json({ ok: false, error: "Provide orderId or token." }, { status: 400 }),
        req
      );
    }

    const admin = getSupabaseAdmin();
    await expireOverduePaymentOrders(admin);

    let targetOrderId = orderId;
    if (!targetOrderId && token) {
      const { data: linkRow, error: linkErr } = await admin
        .from("payment_links")
        .select("id, paid_order_id")
        .eq("token", token)
        .maybeSingle();

      if (linkErr) throw new Error(linkErr.message);
      if (!linkRow) {
        return withBillingCors(
          NextResponse.json({ ok: false, error: "Payment link not found." }, { status: 404 }),
          req
        );
      }
      if (linkRow.paid_order_id) {
        targetOrderId = linkRow.paid_order_id;
      } else {
        const { data: latestOrder } = await admin
          .from("payment_orders")
          .select("order_id")
          .eq("payment_link_id", linkRow.id)
          .order("created_at", { ascending: false })
          .limit(1);
        targetOrderId = latestOrder?.[0]?.order_id || "";
      }
    }

    if (!targetOrderId) {
      return withBillingCors(
        NextResponse.json({ ok: false, error: "No checkout session found yet." }, { status: 404 }),
        req
      );
    }

    const { data: initialOrder, error: initErr } = await admin
      .from("payment_orders")
      .select("*, payment_links(token, plan_label, duration_days, status), restaurants(name, slug)")
      .eq("order_id", targetOrderId)
      .maybeSingle();

    if (initErr) throw new Error(initErr.message);
    if (!initialOrder) {
      return withBillingCors(
        NextResponse.json({ ok: false, error: "Payment order not found." }, { status: 404 }),
        req
      );
    }

    let pollResult = null;
    if (initialOrder.status !== "PAID" && initialOrder.status !== "CANCELLED") {
      pollResult = await pollGmailOnce({ manual });
    }

    const { data: freshOrder } = await admin
      .from("payment_orders")
      .select("*, payment_links(token, plan_label, duration_days, status), restaurants(name, slug)")
      .eq("order_id", targetOrderId)
      .single();

    let txInfo: any = null;
    if (freshOrder?.transaction_id) {
      const { data: txRow } = await admin
        .from("payment_transactions")
        .select("tx_id, utr, fam_tx_id, sender, received_at")
        .eq("tx_id", freshOrder.transaction_id)
        .maybeSingle();
      txInfo = txRow;
    }

    return withBillingCors(
      NextResponse.json({
        ok: true,
        orderId: freshOrder.order_id,
        status: freshOrder.status,
        paid: freshOrder.status === "PAID",
        latePayment: Boolean(freshOrder.late_payment),
        baseAmount: Number(freshOrder.base_amount),
        amount: Number(freshOrder.amount),
        expiresAt: freshOrder.expires_at,
        paidAt: freshOrder.paid_at,
        transactionId: freshOrder.transaction_id,
        utr: txInfo?.utr || null,
        famTxId: txInfo?.fam_tx_id || null,
        sender: txInfo?.sender || null,
        planLabel: freshOrder.payment_links?.plan_label || "TableTapy Subscription",
        durationDays: Number(freshOrder.payment_links?.duration_days || 30),
        restaurantName: freshOrder.restaurants?.name || "",
        pollWarning: pollResult?.error || null,
      }),
      req
    );
  } catch (err: any) {
    return withBillingCors(
      NextResponse.json(
        { ok: false, error: err?.message || "Failed to verify payment status." },
        { status: 500 }
      ),
      req
    );
  }
}
